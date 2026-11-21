import "server-only";

import type OpenAI from "openai";

import { MAX_SOURCES, isSafeUrl, type Source } from "./shared";

// A url_citation annotation as returned by the Responses API. Indexes are
// relative to the `text` of the output_text part identified by `part`.
export type Citation = {
  source: number;
  part: number;
  startIndex: number;
  endIndex: number;
  url: string;
  title: string;
};

// One record per web_search_call output item. Metadata only: never add query
// text, URLs, or source titles here.
export type WebSearchCallRecord = {
  action: string;
  status: string;
};

export type ToolCallCounts = {
  // Every web_search_call item in the output, whatever its status.
  total: number;
  search: number;
  openPage: number;
  findInPage: number;
  // Items whose status is "completed".
  completed: number;
  // Sum of action.queries.length across search actions.
  queries: number;
  calls: WebSearchCallRecord[];
};

export type ExtractedAnswer = {
  text: string;
  sources: Source[];
  citations: Citation[];
  toolCalls: ToolCallCounts;
};

const MARKDOWN_LINK = /\(?\[([^\]\n]+)\]\((https?:\/\/(?:[^\s()]|\([^\s()]*\))+)\)\)?/g;

type OutputText = OpenAI.Responses.ResponseOutputText;
type UrlCitation = OpenAI.Responses.ResponseOutputText.URLCitation;

function isUrlCitation(annotation: OutputText["annotations"][number]): annotation is UrlCitation {
  return annotation.type === "url_citation";
}

function normalizeUrl(value: string): string {
  const url = new URL(value);
  if (url.searchParams.get("utm_source") === "openai") url.searchParams.delete("utm_source");
  return url.toString();
}

function sourceTitle(title: string | undefined, url: string): string {
  const trimmed = title?.trim().slice(0, 200);
  return trimmed || new URL(url).hostname.replace(/^www\./, "");
}

function marker(text: string, start: number, source: number | undefined): string {
  if (!source) return "";
  const needsSpace = start > 0 && !/\s/.test(text[start - 1]);
  return `${needsSpace ? " " : ""}[${source}]`;
}

function count(text: string, char: string): number {
  return text.split(char).length - 1;
}

// A cited span is either the model's inline markdown link, which gets replaced
// by the marker, or plain text, which keeps its words and gets the marker
// appended. Anything else means the indexes don't line up with this text.
function classifySpan(text: string, start: number, end: number, url: string) {
  const span = text.slice(start, end).trim();
  const host = new URL(url).hostname.replace(/^www\./, "");
  const balanced = count(span, "(") === count(span, ")") && count(span, "[") === count(span, "]");
  if (/^\(?\[[^\]\n]*\]\([\s\S]*\)\)?$/.test(span)) {
    return balanced && (span.includes(url) || span.includes(host)) ? "link" : "mismatch";
  }
  const isWordChar = (char: string | undefined) => !!char && /[\p{L}\p{N}]/u.test(char);
  const onBoundaries = !isWordChar(text[start - 1]) && !isWordChar(text[end]);
  return span && !/[[\]()]/.test(span) && onBoundaries ? "text" : "mismatch";
}

export function extractAnswer(response: OpenAI.Responses.Response): ExtractedAnswer {
  const sources: Source[] = [];
  const numberByUrl = new Map<string, number>();
  const citations: Citation[] = [];
  const toolCalls: ToolCallCounts = {
    total: 0,
    search: 0,
    openPage: 0,
    findInPage: 0,
    completed: 0,
    queries: 0,
    calls: [],
  };

  const register = (rawUrl: string, title: string | undefined): number | undefined => {
    if (!isSafeUrl(rawUrl)) return undefined;
    const url = normalizeUrl(rawUrl);
    const existing = numberByUrl.get(url);
    if (existing) return existing;
    if (sources.length >= MAX_SOURCES) return undefined;
    sources.push({ title: sourceTitle(title, url), url });
    numberByUrl.set(url, sources.length);
    return sources.length;
  };

  const parts: string[] = [];
  for (const item of response.output ?? []) {
    if (item.type === "web_search_call") {
      toolCalls.total += 1;
      if (item.action?.type === "search") toolCalls.search += 1;
      else if (item.action?.type === "open_page") toolCalls.openPage += 1;
      else if (item.action?.type === "find_in_page") toolCalls.findInPage += 1;
      if (item.status === "completed") toolCalls.completed += 1;
      if (item.action?.type === "search") toolCalls.queries += item.action.queries?.length ?? 0;
      toolCalls.calls.push({ action: item.action?.type ?? "unknown", status: item.status ?? "unknown" });
      continue;
    }
    if (item.type !== "message") continue;

    for (const content of item.content) {
      if (content.type !== "output_text") continue;
      const partIndex = parts.length;
      let text = content.text;

      const annotations = content.annotations
        .filter(isUrlCitation)
        .map((annotation) => {
          const source = register(annotation.url, annotation.title);
          if (source) {
            citations.push({
              source,
              part: partIndex,
              startIndex: annotation.start_index,
              endIndex: annotation.end_index,
              url: sources[source - 1].url,
              title: sources[source - 1].title,
            });
          }
          return { ...annotation, source };
        })
        .sort((a, b) => b.start_index - a.start_index);

      // Work from the end backwards so earlier indexes stay valid. Spans whose
      // indexes don't line up with the text are left for the link cleanup below.
      let boundary = text.length;
      for (const annotation of annotations) {
        const { start_index: start, end_index: end } = annotation;
        if (!annotation.source || start < 0 || end > boundary || start > end) continue;
        const kind = classifySpan(text, start, end, annotation.url);
        if (kind === "link") {
          text = text.slice(0, start) + marker(text, start, annotation.source) + text.slice(end);
        } else if (kind === "text") {
          text = text.slice(0, end) + marker(text, end, annotation.source) + text.slice(end);
        } else {
          continue;
        }
        boundary = start;
      }

      text = text.replace(MARKDOWN_LINK, (_match, label: string, url: string, offset: number, whole: string) => {
        const source = isSafeUrl(url) ? numberByUrl.get(normalizeUrl(url)) : undefined;
        return source ? marker(whole, offset, source) : label;
      });

      parts.push(text.trim());
    }
  }

  return { text: parts.filter(Boolean).join("\n\n"), sources, citations, toolCalls };
}
