"use client";

import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import {
  HELP_MODES,
  MAX_ANSWER_CHARS,
  MAX_HISTORY_MESSAGES,
  MAX_QUESTION_CHARS,
  MAX_TOTAL_CHARS,
  detectGame,
  getModeLabel,
  isSafeUrl,
  stripCitationMarkers,
  type AskResponse,
  type ChatMessage,
  type HelpMode,
  type Source,
} from "@/lib/counselor/shared";

type PlayerMessage = { id: number; role: "player"; text: string };
type CounselorMessage = {
  id: number;
  role: "counselor";
  mode: HelpMode;
  text: string;
  sources: Source[];
};
type Answer = { text: string; sources: Source[] };
type ConversationMessage = PlayerMessage | CounselorMessage;

type Conversation = {
  game: string | null;
  messages: ConversationMessage[];
};

type RequestTarget = "question" | "followUp";

type Block =
  | { type: "paragraph"; text: string }
  | { type: "steps"; start: number; items: string[] }
  | { type: "tips"; items: string[] };

const fieldClass =
  "w-full rounded-xl border bg-background px-4 py-3 text-base text-foreground placeholder:text-muted/80 transition-colors hover:border-grape/60 focus:border-lime";

const NETWORK_ERROR = "Couldn’t reach Game Counselor. Check your connection and try again.";

function toHistory(messages: ConversationMessage[], nextQuestion: string): ChatMessage[] {
  const history: ChatMessage[] = [
    ...messages.map((message) =>
      message.role === "player"
        ? { role: "user" as const, content: message.text }
        : {
            role: "assistant" as const,
            content: stripCitationMarkers(message.text, message.sources.length).slice(
              0,
              MAX_ANSWER_CHARS,
            ),
          },
    ),
    { role: "user" as const, content: nextQuestion },
  ].slice(-MAX_HISTORY_MESSAGES);

  let total = history.reduce((sum, message) => sum + message.content.length, 0);
  while (history.length > 1 && total > MAX_TOTAL_CHARS) {
    total -= history.shift()!.content.length;
  }
  return history;
}

function stripEmphasis(text: string): string {
  return text.replace(/\*\*(.+?)\*\*/g, "$1").replace(/(^|\W)\*(\S(?:.*?\S)?)\*(?=\W|$)/g, "$1$2");
}

function parseAnswer(text: string): Block[] {
  const blocks: Block[] = [];
  let paragraph: string[] = [];

  const flushParagraph = () => {
    if (paragraph.length) blocks.push({ type: "paragraph", text: paragraph.join(" ") });
    paragraph = [];
  };

  for (const rawLine of text.split("\n")) {
    const line = rawLine.trim();
    const step = line.match(/^(\d+)[.)]\s+(.*)$/);
    const tip = line.match(/^[-*•]\s+(.*)$/);
    const last = blocks[blocks.length - 1];

    if (!line) {
      flushParagraph();
    } else if (step) {
      flushParagraph();
      const item = stripEmphasis(step[2]);
      if (last?.type === "steps") last.items.push(item);
      else blocks.push({ type: "steps", start: Number(step[1]), items: [item] });
    } else if (tip) {
      flushParagraph();
      const item = stripEmphasis(tip[1]);
      if (last?.type === "tips") last.items.push(item);
      else blocks.push({ type: "tips", items: [item] });
    } else {
      paragraph.push(stripEmphasis(line.replace(/^#+\s*/, "")));
    }
  }
  flushParagraph();
  return blocks;
}

function hostname(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

function SourceLink({ source, className, children, label }: {
  source: Source;
  className: string;
  children: ReactNode;
  label?: string;
}) {
  return (
    <a
      href={source.url}
      target="_blank"
      rel="noopener noreferrer"
      referrerPolicy="no-referrer"
      aria-label={label}
      className={className}
    >
      {children}
    </a>
  );
}

// Turns "[n]" markers that point at a known source into citation links; any
// other bracketed number stays as plain text.
function InlineText({ text, sources }: { text: string; sources: Source[] }) {
  if (!sources.length) return <>{text}</>;
  return (
    <>
      {text.split(/(\[\d{1,2}\])/).map((piece, index) => {
        const number = piece.match(/^\[(\d{1,2})\]$/)?.[1];
        const source = number ? sources[Number(number) - 1] : undefined;
        if (!source) return piece;
        return (
          <sup key={index} className="ml-0.5">
            <SourceLink
              source={source}
              label={`Source ${number}: ${source.title} (opens in a new tab)`}
              className="rounded px-0.5 font-mono text-xs font-semibold text-lime underline-offset-2 hover:underline"
            >
              [{number}]
            </SourceLink>
          </sup>
        );
      })}
    </>
  );
}

function AnswerText({ text, sources }: Answer) {
  return (
    <>
      <div className="mt-3 space-y-3">
        {parseAnswer(text).map((block, index) =>
          block.type === "paragraph" ? (
            <p key={index} className="break-words">
              <InlineText text={block.text} sources={sources} />
            </p>
          ) : block.type === "steps" ? (
            <ol
              key={index}
              start={block.start}
              className="list-decimal space-y-2 pl-6 marker:font-mono marker:text-lime"
            >
              {block.items.map((item, itemIndex) => (
                <li key={itemIndex}>
                  <InlineText text={item} sources={sources} />
                </li>
              ))}
            </ol>
          ) : (
            <ul key={index} className="list-[square] space-y-2 pl-6 marker:text-lime">
              {block.items.map((item, itemIndex) => (
                <li key={itemIndex}>
                  <InlineText text={item} sources={sources} />
                </li>
              ))}
            </ul>
          ),
        )}
      </div>
      {sources.length > 0 && (
        <div className="mt-4 border-t border-line pt-3">
          <p className="text-sm font-medium text-muted">Sources</p>
          <ol className="mt-2 space-y-1.5 text-sm">
            {sources.map((source, index) => (
              <li key={source.url} className="flex gap-2">
                <span className="font-mono text-lime">[{index + 1}]</span>
                <span className="min-w-0 break-words">
                  <SourceLink
                    source={source}
                    label={`${source.title} (opens in a new tab)`}
                    className="text-foreground/90 underline decoration-line underline-offset-2 transition-colors hover:text-lime"
                  >
                    {source.title}
                  </SourceLink>
                  <span className="text-muted"> · {hostname(source.url)}</span>
                </span>
              </li>
            ))}
          </ol>
        </div>
      )}
    </>
  );
}

export default function CounselorComposer() {
  const [question, setQuestion] = useState("");
  const [mode, setMode] = useState<HelpMode>("quick");
  const [questionError, setQuestionError] = useState(false);
  const [conversation, setConversation] = useState<Conversation | null>(null);
  const [conversationCount, setConversationCount] = useState(0);
  const [followUp, setFollowUp] = useState("");
  const [followUpError, setFollowUpError] = useState(false);
  const [pending, setPending] = useState<RequestTarget | null>(null);
  const [requestError, setRequestError] = useState<{
    target: RequestTarget;
    message: string;
  } | null>(null);
  const [cooldown, setCooldown] = useState(0);

  const questionRef = useRef<HTMLTextAreaElement>(null);
  const followUpRef = useRef<HTMLTextAreaElement>(null);
  const responseHeadingRef = useRef<HTMLHeadingElement>(null);
  const abortRef = useRef<AbortController | null>(null);

  const busy = pending !== null || cooldown > 0;

  useEffect(() => {
    if (conversationCount > 0) {
      responseHeadingRef.current?.focus();
    }
  }, [conversationCount]);

  useEffect(() => {
    if (cooldown <= 0) return;
    const timer = setTimeout(() => setCooldown((seconds) => seconds - 1), 1000);
    return () => clearTimeout(timer);
  }, [cooldown]);

  useEffect(() => () => abortRef.current?.abort(), []);

  async function ask(
    target: RequestTarget,
    nextMode: HelpMode,
    messages: ChatMessage[],
  ): Promise<Answer | null> {
    const controller = new AbortController();
    abortRef.current = controller;
    setPending(target);
    setRequestError(null);

    try {
      const response = await fetch("/api/ask", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode: nextMode, messages }),
        signal: controller.signal,
      });
      const data = (await response.json()) as AskResponse;
      if (data.ok) {
        const sources = (data.sources ?? []).filter((source) => isSafeUrl(source.url));
        return { text: data.answer, sources };
      }

      setRequestError({ target, message: data.error.message });
      if (data.error.code === "rate_limited") {
        setCooldown(Math.min(data.error.retryAfterSeconds ?? 30, 600));
      }
      return null;
    } catch {
      if (!controller.signal.aborted) setRequestError({ target, message: NETWORK_ERROR });
      return null;
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null;
        setPending(null);
      }
    }
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;

    const text = question.trim();
    if (!text) {
      setQuestionError(true);
      questionRef.current?.focus();
      return;
    }
    setQuestionError(false);

    const askedMode = mode;
    const answer = await ask("question", askedMode, [{ role: "user", content: text }]);
    if (answer === null) return;

    setConversation({
      game: detectGame(text),
      messages: [
        { id: 1, role: "player", text },
        { id: 2, role: "counselor", mode: askedMode, ...answer },
      ],
    });
    setConversationCount((count) => count + 1);
    setFollowUp("");
    setFollowUpError(false);
  }

  async function handleFollowUp(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!conversation || busy) return;

    const text = followUp.trim();
    if (!text) {
      setFollowUpError(true);
      followUpRef.current?.focus();
      return;
    }
    setFollowUpError(false);

    const askedMode = mode;
    const answer = await ask("followUp", askedMode, toHistory(conversation.messages, text));
    if (answer === null) return;

    const nextId = conversation.messages.length + 1;
    setConversation({
      ...conversation,
      messages: [
        ...conversation.messages,
        { id: nextId, role: "player", text },
        { id: nextId + 1, role: "counselor", mode: askedMode, ...answer },
      ],
    });
    setFollowUp("");
  }

  function handleReset() {
    abortRef.current?.abort();
    abortRef.current = null;
    setPending(null);
    setRequestError(null);
    setQuestion("");
    setMode("quick");
    setQuestionError(false);
    setConversation(null);
    setFollowUp("");
    setFollowUpError(false);
    questionRef.current?.focus();
  }

  function buttonLabel(target: RequestTarget, idle: string) {
    if (pending === target) return "Thinking…";
    if (cooldown > 0) return `Try again in ${cooldown}s`;
    return idle;
  }

  return (
    <div className="max-w-3xl">
      <form
        onSubmit={handleSubmit}
        noValidate
        aria-busy={pending === "question" || undefined}
        className="pixel-corners rounded-2xl border border-line bg-panel p-5 sm:p-7"
      >
        <label htmlFor="question" className="block text-xl font-semibold sm:text-2xl">
          What are you stuck on?
        </label>
        <p id="question-hint" className="mt-1 text-muted">
          Ask in your own words. Mention the game and what’s happening, like you would with a
          friend.
        </p>
        <textarea
          ref={questionRef}
          id="question"
          name="question"
          rows={4}
          maxLength={MAX_QUESTION_CHARS}
          readOnly={pending === "question"}
          placeholder="I’m playing Halo 3. How do I defeat the Scarab?"
          value={question}
          onChange={(event) => {
            setQuestion(event.target.value);
            if (questionError) setQuestionError(false);
          }}
          aria-invalid={questionError || undefined}
          aria-describedby={questionError ? "question-hint question-error" : "question-hint"}
          className={`${fieldClass} mt-4 min-h-32 resize-y border-2 text-lg leading-relaxed ${questionError ? "border-rose-300" : "border-line"}`}
        />

        {questionError && (
          <p
            id="question-error"
            role="alert"
            className="mt-3 rounded-xl border border-rose-300/40 bg-rose-300/10 px-4 py-3 text-sm text-rose-100"
          >
            Type your question first. Mention the game and what you’re stuck on, and we’ll take
            it from there.
          </p>
        )}

        {requestError?.target === "question" && (
          <p
            role="alert"
            className="mt-3 rounded-xl border border-rose-300/40 bg-rose-300/10 px-4 py-3 text-sm text-rose-100"
          >
            {requestError.message}
          </p>
        )}

        <div className="mt-4 flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
            <button
              type="submit"
              disabled={busy}
              className="rounded-xl bg-lime px-7 py-3.5 text-lg font-semibold text-background transition-colors hover:bg-lime/85 active:translate-y-px disabled:cursor-not-allowed disabled:opacity-60 disabled:hover:bg-lime"
            >
              {buttonLabel("question", "Ask Game Counselor")}
            </button>
            {question && (
              <button
                type="button"
                onClick={handleReset}
                className="rounded-xl px-4 py-2.5 font-medium text-muted transition-colors hover:bg-panel-raised hover:text-foreground"
              >
                Clear
              </button>
            )}
          </div>

          <div className="flex items-center gap-2 text-sm text-muted">
            <label htmlFor="help-mode">Response style:</label>
            <select
              id="help-mode"
              name="help-mode"
              value={mode}
              onChange={(event) => setMode(event.target.value as HelpMode)}
              className="cursor-pointer rounded-lg border border-line bg-background px-2 py-1.5 text-sm text-foreground transition-colors hover:border-grape/60 focus:border-lime"
            >
              {HELP_MODES.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </div>
        </div>

        <p role="status" className={pending === "question" ? "mt-4 text-sm text-lime" : "sr-only"}>
          {pending === "question" ? "Game Counselor is thinking…" : ""}
        </p>

        <p className="mt-5 text-sm text-muted">
          Questions are sent to an AI model (OpenAI GPT-5.5) and may be retained by the
          provider. Answers aren’t verified. Don’t include personal info.
        </p>
      </form>

      {conversation && (
        <section
          aria-labelledby="response-heading"
          className="mt-6 rounded-2xl border border-line bg-panel p-5 sm:p-7"
        >
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="font-mono text-sm uppercase tracking-wider text-grape">
                Conversation
              </p>
              <h2
                id="response-heading"
                ref={responseHeadingRef}
                tabIndex={-1}
                className="mt-1 break-words text-xl font-semibold sm:text-2xl"
              >
                {conversation.game ?? "Your question"}
              </h2>
            </div>
            <button
              type="button"
              onClick={handleReset}
              className="rounded-xl border border-line px-4 py-2 text-sm font-medium transition-colors hover:border-grape/70 hover:bg-panel-raised"
            >
              Start a new question
            </button>
          </div>

          <div role="log" aria-label="Conversation" className="mt-5">
            <ol className="space-y-4">
              {conversation.messages.map((message) =>
                message.role === "player" ? (
                  <li
                    key={message.id}
                    className="ml-auto max-w-[90%] rounded-xl bg-panel-raised px-4 py-3 sm:max-w-[80%]"
                  >
                    <p className="text-sm font-medium text-muted">You asked</p>
                    <p className="mt-1 whitespace-pre-line break-words">{message.text}</p>
                  </li>
                ) : (
                  <li
                    key={message.id}
                    className="rounded-xl border border-line bg-background px-4 py-4 sm:px-5"
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="font-semibold">Game Counselor</p>
                      <span className="rounded-md border border-lime/50 px-2 py-0.5 font-mono text-xs font-semibold uppercase tracking-wider text-lime">
                        AI answer · not verified
                      </span>
                      <span className="rounded-md bg-grape/15 px-2 py-0.5 text-xs font-medium text-grape">
                        {getModeLabel(message.mode)}
                      </span>
                    </div>
                    <AnswerText text={message.text} sources={message.sources} />
                  </li>
                ),
              )}
            </ol>
          </div>

          <form
            onSubmit={handleFollowUp}
            noValidate
            aria-busy={pending === "followUp" || undefined}
            className="mt-6 border-t border-line pt-5"
          >
            <label htmlFor="follow-up" className="block font-medium">
              Ask a follow-up
            </label>
            <p id="follow-up-hint" className="mt-1 text-sm text-muted">
              Replies use your selected response style: {getModeLabel(mode)}.
            </p>
            <textarea
              ref={followUpRef}
              id="follow-up"
              name="follow-up"
              rows={2}
              maxLength={MAX_QUESTION_CHARS}
              readOnly={pending === "followUp"}
              placeholder="Anything else you’d like to know?"
              value={followUp}
              onChange={(event) => {
                setFollowUp(event.target.value);
                if (followUpError) setFollowUpError(false);
              }}
              aria-invalid={followUpError || undefined}
              aria-describedby={followUpError ? "follow-up-hint follow-up-error" : "follow-up-hint"}
              className={`${fieldClass} mt-2 resize-y ${followUpError ? "border-rose-300" : "border-line"}`}
            />
            {followUpError && (
              <p id="follow-up-error" role="alert" className="mt-2 text-sm text-rose-200">
                Type a follow-up question first, then send it.
              </p>
            )}
            {requestError?.target === "followUp" && (
              <p role="alert" className="mt-2 text-sm text-rose-200">
                {requestError.message}
              </p>
            )}
            <button
              type="submit"
              disabled={busy}
              className="mt-3 rounded-xl bg-grape px-5 py-2.5 font-semibold text-background transition-colors hover:bg-grape/85 active:translate-y-px disabled:cursor-not-allowed disabled:opacity-60 disabled:hover:bg-grape"
            >
              {buttonLabel("followUp", "Send follow-up")}
            </button>
            <p
              role="status"
              className={pending === "followUp" ? "mt-3 text-sm text-lime" : "sr-only"}
            >
              {pending === "followUp" ? "Game Counselor is thinking…" : ""}
            </p>
          </form>

          <p className="mt-5 text-sm text-muted">
            AI answers can be wrong. When sources are listed, check them before relying on the
            answer.
          </p>
        </section>
      )}
    </div>
  );
}
