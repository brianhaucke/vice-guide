"use client";

import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import {
  MAX_ANSWER_CHARS,
  MAX_HISTORY_MESSAGES,
  MAX_QUESTION_CHARS,
  MAX_TOTAL_CHARS,
  isSafeUrl,
  stripCitationMarkers,
  type AskResponse,
  type ChatMessage,
  type HelpMode,
  type Source,
  type SpeechGrant,
} from "@/lib/counselor/shared";
import { parseAnswer } from "@/lib/counselor/answer-format";
import { MAX_RECORDING_SECONDS } from "@/lib/voice/browser/recorder";
import { voiceStatusText } from "@/lib/voice/browser/voice-turn";
import { useVoiceTurn, type VoiceTarget } from "./use-voice-turn";
import VgOrb from "./vg-orb";
import { MicButton, SpeechNotice, VoiceStatusBar } from "./voice-controls";

// Vice Guide always answers in the Direct Answer style.
const MODE: HelpMode = "quick";

type PlayerMessage = { id: number; role: "player"; text: string };
// `text` is the answer exactly as /api/ask returned it, and `speech` is the
// grant that lets /api/voice/speak read that exact text aloud.
type CounselorMessage = { id: number; role: "counselor"; text: string; sources: Source[]; speech?: SpeechGrant };
type Answer = { text: string; sources: Source[]; speech?: SpeechGrant };
type ConversationMessage = PlayerMessage | CounselorMessage;

type Conversation = {
  messages: ConversationMessage[];
};

type RequestTarget = "question" | "followUp";

const fieldClass =
  "w-full rounded-xl border bg-background/80 px-4 py-3 text-base text-foreground placeholder:text-muted/70 transition-colors hover:border-violet/50 focus:border-cyan";

const alertClass =
  "rounded-xl border border-red-400/40 bg-red-400/10 px-4 py-3 text-sm text-red-100";

const NETWORK_ERROR = "Couldn’t reach Vice Guide. Check your connection and try again.";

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
              className="rounded px-0.5 font-mono text-xs font-semibold text-cyan underline-offset-2 hover:underline"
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
              className="list-decimal space-y-2 pl-6 marker:font-mono marker:text-pink"
            >
              {block.items.map((item, itemIndex) => (
                <li key={itemIndex}>
                  <InlineText text={item} sources={sources} />
                </li>
              ))}
            </ol>
          ) : (
            <ul key={index} className="list-[square] space-y-2 pl-6 marker:text-pink">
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
        <details className="group mt-4">
          <summary
            aria-label={`Sources (${sources.length})`}
            title="Sources"
            className="inline-flex cursor-pointer list-none items-center gap-0.5 rounded p-0.5 text-muted/60 transition-colors hover:text-muted [&::-webkit-details-marker]:hidden"
          >
            <svg
              aria-hidden="true"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="round"
              strokeLinejoin="round"
              className="size-4"
            >
              <path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20V3H6.5A2.5 2.5 0 0 0 4 5.5v14Z" />
              <path d="M4 19.5A2.5 2.5 0 0 0 6.5 22H20v-5" />
            </svg>
            <svg
              aria-hidden="true"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="round"
              strokeLinejoin="round"
              className="size-3 transition-transform group-open:rotate-180"
            >
              <path d="m6 9 6 6 6-6" />
            </svg>
          </summary>
          <ol className="mt-2 space-y-1.5 text-sm">
            {sources.map((source, index) => (
              <li key={source.url} className="flex gap-2">
                <span className="font-mono text-cyan">[{index + 1}]</span>
                <span className="min-w-0 break-words">
                  <SourceLink
                    source={source}
                    label={`${source.title} (opens in a new tab)`}
                    className="text-foreground/90 underline decoration-line underline-offset-2 transition-colors hover:text-cyan"
                  >
                    {source.title}
                  </SourceLink>
                  <span className="text-muted"> · {hostname(source.url)}</span>
                </span>
              </li>
            ))}
          </ol>
        </details>
      )}
    </>
  );
}

// Screen readers hear this; sighted players see the orb instead. `done` is
// spoken when the request finishes; live regions only announce changes, so
// each message is read once.
function ThinkingStatus({ active, done = "" }: { active: boolean; done?: string }) {
  return (
    <p role="status" className="sr-only">
      {active ? "Vicki is thinking…" : done}
    </p>
  );
}

// Border, opacity, and cursor for a question field: tinted cyan while its
// request is in flight (the orb sits on top), red when invalid.
function fieldStateClass(busy: boolean, invalid: boolean) {
  if (busy) return "cursor-not-allowed border-cyan/35 opacity-70";
  return invalid ? "border-red-400" : "border-line";
}

// Wraps a question field and, while `active`, puts the VG orb in front of it.
// Shared by the main and follow-up fields so their loading states match.
function OrbField({
  active,
  className = "",
  children,
}: {
  active: boolean;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div className={`relative ${className}`}>
      {children}
      {/* Absolutely positioned, so it takes no layout space. It is taller than
          the field and overhangs into the gaps above and below. The 3.5px lift
          offsets the ~7px inline gap below the textarea, centring the orb on
          the field itself rather than on this wrapper. */}
      {active && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute top-[calc(50%-3.5px)] left-1/2 z-10 -translate-x-1/2 -translate-y-1/2"
        >
          <div className="vg-orb-float">
            <VgOrb className="size-32 sm:size-40 lg:size-44" />
          </div>
        </div>
      )}
    </div>
  );
}

// `voiceEnabled` comes from the server (isVoiceEnabled). The mic also needs a
// browser that can record; otherwise the disabled placeholder stays.
export default function CounselorComposer({ voiceEnabled = false }: { voiceEnabled?: boolean }) {
  const [question, setQuestion] = useState("");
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
  // True only after a successful main question, until the next request or reset.
  const [answerReady, setAnswerReady] = useState(false);
  // Asks for the question field to be focused once it is enabled again.
  // "force" always moves focus; "ifLost" only when focus fell to the page.
  const [questionFocus, setQuestionFocus] = useState<{ mode: "force" | "ifLost" } | null>(
    null,
  );

  const questionRef = useRef<HTMLTextAreaElement>(null);
  const followUpRef = useRef<HTMLTextAreaElement>(null);
  const responseSectionRef = useRef<HTMLElement>(null);
  const abortRef = useRef<AbortController | null>(null);

  const {
    state: voiceState,
    supported: voiceSupported,
    cooldown: voiceCooldown,
    audioRef,
    start: startVoiceTurn,
    stop: stopRecording,
    cancel: cancelVoice,
    stopSpeaking,
    playAnswer,
  } = useVoiceTurn({
    submit: (target, text) => submitQuestion(target, text),
    // Voice replaces any typed draft with what was heard (it's what's asked).
    onTranscript: (target, text) => {
      if (target === "question") {
        setQuestion(text);
        setQuestionError(false);
      } else {
        setFollowUp(text);
        setFollowUpError(false);
      }
    },
    onError: (target, message) => setRequestError({ target, message }),
    cancelAsk: () => abortRef.current?.abort(),
  });
  const voiceOn = voiceEnabled && voiceSupported;
  const { phase: voicePhase, target: voiceTarget } = voiceState;
  // While a recording is in progress or being transcribed, typed submits wait.
  const voiceCapturing = voicePhase === "recording" || voicePhase === "transcribing";

  // The voice stage of one form: "idle" unless its voice question is underway.
  function voiceStage(target: VoiceTarget) {
    if (voiceTarget !== target) return "idle";
    return voicePhase === "recording" || voicePhase === "transcribing" || voicePhase === "asking" ? voicePhase : "idle";
  }

  const busy = pending !== null || cooldown > 0 || voiceCapturing;

  // Runs only after a successful main question (the count never changes for
  // follow-ups, errors, cancellation, or reset), once the answer is in the DOM.
  // Scrolls the top of "Vicki's take" into view. Keyboard focus is left alone.
  useEffect(() => {
    if (conversationCount === 0) return;
    const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    responseSectionRef.current?.scrollIntoView({
      behavior: reduceMotion ? "auto" : "smooth",
      block: "start",
    });
  }, [conversationCount]);

  useEffect(() => {
    if (cooldown <= 0) return;
    const timer = setTimeout(() => setCooldown((seconds) => seconds - 1), 1000);
    return () => clearTimeout(timer);
  }, [cooldown]);

  useEffect(() => () => abortRef.current?.abort(), []);

  // Every caller clears `pending` first, so the field is enabled by the time
  // this runs.
  useEffect(() => {
    if (!questionFocus) return;
    const active = document.activeElement;
    if (questionFocus.mode === "force" || !active || active === document.body) {
      questionRef.current?.focus();
    }
  }, [questionFocus]);

  async function ask(target: RequestTarget, messages: ChatMessage[]): Promise<Answer | null> {
    // A new request always replaces the one in flight.
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setPending(target);
    setRequestError(null);
    setAnswerReady(false);

    try {
      const response = await fetch("/api/ask", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode: MODE, messages }),
        signal: controller.signal,
      });
      const data = (await response.json()) as AskResponse;
      if (data.ok) {
        const sources = (data.sources ?? []).filter((source) => isSafeUrl(source.url));
        return { text: data.answer, sources, speech: data.speech };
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

  // The one path from a question to an answer, shared by typing and voice.
  // Returns the new counselor message, or null if there's no answer (the
  // error, if any, is already shown).
  async function submitQuestion(target: RequestTarget, text: string): Promise<CounselorMessage | null> {
    if (target === "question") {
      const answer = await ask("question", [{ role: "user", content: text }]);
      if (answer === null) {
        // The field was disabled mid-request, so hand focus back after an error.
        setQuestionFocus({ mode: "ifLost" });
        return null;
      }

      const message: CounselorMessage = { id: 2, role: "counselor", ...answer };
      setConversation({
        messages: [{ id: 1, role: "player", text }, message],
      });
      setConversationCount((count) => count + 1);
      setAnswerReady(true);
      setFollowUp("");
      setFollowUpError(false);
      // Clear the input only if it still holds the question just answered, so a
      // new draft typed while Vicki was thinking survives.
      setQuestion((current) => (current.trim() === text ? "" : current));
      return message;
    }

    if (!conversation) return null;
    const answer = await ask("followUp", toHistory(conversation.messages, text));
    if (answer === null) return null;

    const nextId = conversation.messages.length + 1;
    const message: CounselorMessage = { id: nextId + 1, role: "counselor", ...answer };
    setConversation({
      ...conversation,
      messages: [...conversation.messages, { id: nextId, role: "player", text }, message],
    });
    setFollowUp("");
    return message;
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
    cancelVoice();
    await submitQuestion("question", text);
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
    cancelVoice();
    await submitQuestion("followUp", text);
  }

  // Clears only the draft: the conversation, any request in flight, and the
  // cooldown are left alone. Reusable by the future microphone button.
  function handleClearDraft() {
    setQuestion("");
    setQuestionError(false);
    questionRef.current?.focus();
  }

  function startVoice(target: VoiceTarget) {
    setRequestError(null);
    setQuestionError(false);
    setFollowUpError(false);
    void startVoiceTurn(target);
  }

  function handleReset() {
    cancelVoice();
    abortRef.current?.abort();
    abortRef.current = null;
    setPending(null);
    setAnswerReady(false);
    setRequestError(null);
    setQuestion("");
    setQuestionError(false);
    setConversation(null);
    setFollowUp("");
    setFollowUpError(false);
    // Deferred: the field may still be disabled until the reset renders.
    setQuestionFocus({ mode: "force" });
  }

  function buttonLabel(target: RequestTarget, idle: string) {
    if (pending === target) return "Thinking…";
    if (cooldown > 0) return `Try again in ${cooldown}s`;
    return idle;
  }

  return (
    <div>
      {voiceOn && (
        <>
          <audio ref={audioRef} data-voice="audio" hidden playsInline preload="none" />
          <p role="status" data-voice="announce" className="sr-only">
            {voiceStatusText(voiceState)}
          </p>
        </>
      )}
      <form
        onSubmit={handleSubmit}
        noValidate
        aria-busy={pending === "question" || undefined}
        className="neon-edge rounded-2xl border border-line bg-panel/85 p-5 shadow-2xl shadow-black/40 backdrop-blur sm:p-7"
      >
        <label
          htmlFor="question"
          className="block font-display text-3xl uppercase tracking-wide sm:text-4xl"
        >
          What’s the trouble?
        </label>
        <p id="question-hint" className="mt-1.5 text-muted">
          Missions, secrets, vehicles, and everything in between.
        </p>
        <OrbField active={pending === "question" || voiceStage("question") === "transcribing"} className="mt-5">
          <textarea
            ref={questionRef}
            id="question"
            name="question"
            rows={3}
            maxLength={MAX_QUESTION_CHARS}
            placeholder="Ask Vicki anything about Story Mode…"
            value={question}
            disabled={pending === "question" || voiceStage("question") !== "idle"}
            onChange={(event) => {
              setQuestion(event.target.value);
              if (questionError) setQuestionError(false);
            }}
            aria-invalid={questionError || undefined}
            aria-describedby={questionError ? "question-hint question-error" : "question-hint"}
            className={`${fieldClass} min-h-28 resize-y border-2 text-lg leading-relaxed ${fieldStateClass(pending === "question" || voiceStage("question") !== "idle", questionError)}`}
          />
        </OrbField>
        {voiceStage("question") !== "idle" && (
          <VoiceStatusBar
            stage={voiceStage("question") as "recording" | "transcribing" | "asking"}
            seconds={voiceState.seconds}
            maxSeconds={MAX_RECORDING_SECONDS}
            onCancel={cancelVoice}
          />
        )}
        <ThinkingStatus
          active={pending === "question"}
          done={answerReady ? "Vicki’s answer is ready." : ""}
        />

        {questionError && (
          <p id="question-error" role="alert" className={`${alertClass} mt-3`}>
            Type your question first. Tell Vicki the mission or what’s happening, and we’ll take
            it from there.
          </p>
        )}

        {requestError?.target === "question" && (
          <p role="alert" className={`${alertClass} mt-3`}>
            {requestError.message}
          </p>
        )}

        <div className="mt-4 flex items-center gap-3 max-[359px]:gap-2">
          {voiceOn ? (
            <MicButton
              stage={voiceStage("question")}
              seconds={voiceState.seconds}
              disabled={busy}
              cooldown={voiceCooldown}
              label="Ask Vicki by voice"
              onStart={() => startVoice("question")}
              onStop={stopRecording}
              className="size-12"
            />
          ) : (
            <button
              type="button"
              disabled
              aria-label="Voice input (coming soon)"
              title="Voice input is coming soon"
              className="grid size-12 shrink-0 cursor-not-allowed place-items-center rounded-xl border border-line text-muted/70"
            >
              <svg
                aria-hidden="true"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
                strokeLinejoin="round"
                className="size-5"
              >
                <rect x="9" y="3" width="6" height="11" rx="3" />
                <path d="M5 11a7 7 0 0 0 14 0M12 18v3" />
              </svg>
            </button>
          )}
          {question && (
            <button
              type="button"
              onClick={handleClearDraft}
              disabled={pending === "question"}
              className="rounded-xl px-3 py-2.5 font-medium text-muted max-[359px]:px-2 transition-colors hover:bg-panel-raised hover:text-foreground disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:bg-transparent disabled:hover:text-muted"
            >
              Clear
            </button>
          )}
          <button
            type="submit"
            disabled={busy}
            className="vice-gradient ml-auto h-12 min-w-0 flex-1 rounded-xl px-7 text-lg font-semibold max-sm:px-3 max-[359px]:text-base text-background shadow-lg shadow-pink/20 transition hover:brightness-110 active:translate-y-px disabled:cursor-not-allowed disabled:opacity-60 disabled:hover:brightness-100 sm:flex-none"
          >
            {buttonLabel("question", "Ask Vicki")}
          </button>
        </div>


        <div className="mt-5 text-xs leading-relaxed text-muted sm:text-sm">
          <p>
            If you ask by text, your question is sent to OpenAI to generate a response.
            {voiceOn && (
              <span data-voice="privacy">
                {" "}
                If you ask by voice, your recording is sent to OpenAI for transcription, and the
                resulting answer text is sent to ElevenLabs to generate spoken audio.
              </span>
            )}{" "}
            Answers aren’t verified. Don’t include personal info.
          </p>
          <details data-privacy="details" className="group mt-2">
            <summary className="inline-flex cursor-pointer list-none items-center gap-1 rounded underline decoration-line underline-offset-2 transition-colors hover:text-foreground [&::-webkit-details-marker]:hidden">
              How your data is handled
              <svg
                aria-hidden="true"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
                strokeLinejoin="round"
                className="size-3 transition-transform group-open:rotate-180"
              >
                <path d="m6 9 6 6 6-6" />
              </svg>
            </summary>
            <ul className="mt-2 list-disc space-y-1 pl-5">
              <li>
                Vice Guide has no accounts, database or cookies. Your conversation stays in this
                browser tab and is gone when you reload or close it.
              </li>
              <li>
                Vice Guide’s server doesn’t save your questions
                {voiceOn ? ", recordings" : ""} or answers. Its logs record technical details, such
                as timings and sizes, not what you asked.
              </li>
              <li>
                To apply usage limits, the server holds your IP address in memory. It isn’t written
                to a database or to Vice Guide’s logs. The hosting provider may keep its own
                standard request logs.
              </li>
              <li>
                What you send is handled under the providers’ own policies, including how long they
                keep it:{" "}
                <a
                  href="https://openai.com/policies/privacy-policy/"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="underline decoration-line underline-offset-2 transition-colors hover:text-cyan"
                >
                  OpenAI privacy policy
                  <span className="sr-only"> (opens in a new tab)</span>
                </a>
                {voiceOn && (
                  <>
                    {" · "}
                    <a
                      href="https://elevenlabs.io/privacy-policy"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="underline decoration-line underline-offset-2 transition-colors hover:text-cyan"
                    >
                      ElevenLabs privacy policy
                      <span className="sr-only"> (opens in a new tab)</span>
                    </a>
                  </>
                )}
                .
              </li>
            </ul>
          </details>
        </div>
      </form>

      {conversation && (
        <section
          ref={responseSectionRef}
          aria-labelledby="response-heading"
          className="scroll-mt-4 mt-6 rounded-2xl border border-line bg-panel/85 p-5 backdrop-blur sm:p-7"
        >
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="font-mono text-xs uppercase tracking-[0.2em] text-violet">
                Conversation
              </p>
              <h2
                id="response-heading"
                className="mt-1 font-display text-2xl uppercase tracking-wide sm:text-3xl"
              >
                Vicki’s take
              </h2>
            </div>
            <button
              type="button"
              onClick={handleReset}
              className="rounded-xl border border-line px-4 py-2 text-sm font-medium transition-colors hover:border-violet/60 hover:bg-panel-raised"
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
                    className="rounded-xl border border-line border-l-2 border-l-pink/70 bg-background/80 px-4 py-4 sm:px-5"
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="font-semibold">Vicki</p>
                      <span className="rounded-md border border-cyan/40 px-2 py-0.5 font-mono text-xs font-semibold uppercase tracking-wider text-cyan">
                        AI answer · not verified
                      </span>
                    </div>
                    <AnswerText text={message.text} sources={message.sources} />
                    {voiceState.speech?.messageId === message.id && (
                      <SpeechNotice
                        speech={voiceState.speech}
                        onStop={stopSpeaking}
                        onPlay={playAnswer}
                      />
                    )}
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
              Vicki remembers what you’ve asked so far in this conversation.
            </p>
            <OrbField active={pending === "followUp" || voiceStage("followUp") === "transcribing"} className="mt-2">
              <textarea
                ref={followUpRef}
                id="follow-up"
                name="follow-up"
                rows={2}
                maxLength={MAX_QUESTION_CHARS}
                readOnly={pending === "followUp" || voiceStage("followUp") !== "idle"}
                placeholder="Anything else you’d like to know?"
                value={followUp}
                onChange={(event) => {
                  setFollowUp(event.target.value);
                  if (followUpError) setFollowUpError(false);
                }}
                aria-invalid={followUpError || undefined}
                aria-describedby={followUpError ? "follow-up-hint follow-up-error" : "follow-up-hint"}
                className={`${fieldClass} resize-y ${fieldStateClass(pending === "followUp" || voiceStage("followUp") !== "idle", followUpError)}`}
              />
            </OrbField>
            {voiceStage("followUp") !== "idle" && (
              <VoiceStatusBar
                stage={voiceStage("followUp") as "recording" | "transcribing" | "asking"}
                seconds={voiceState.seconds}
                maxSeconds={MAX_RECORDING_SECONDS}
                onCancel={cancelVoice}
              />
            )}
            {followUpError && (
              <p id="follow-up-error" role="alert" className="mt-2 text-sm text-red-200">
                Type a follow-up question first, then send it.
              </p>
            )}
            {requestError?.target === "followUp" && (
              <p role="alert" className="mt-2 text-sm text-red-200">
                {requestError.message}
              </p>
            )}
            {voiceOn ? (
              <div data-voice="row" className="mt-3 flex items-center gap-3">
                <MicButton
                  stage={voiceStage("followUp")}
                  seconds={voiceState.seconds}
                  disabled={busy}
                  cooldown={voiceCooldown}
                  label="Ask a follow-up by voice"
                  onStart={() => startVoice("followUp")}
                  onStop={stopRecording}
                  className="size-11"
                />
                <button
                  type="submit"
                  disabled={busy}
                  className="rounded-xl bg-cyan px-5 py-2.5 font-semibold text-background transition hover:brightness-110 active:translate-y-px disabled:cursor-not-allowed disabled:opacity-60 disabled:hover:brightness-100"
                >
                  {buttonLabel("followUp", "Send follow-up")}
                </button>
              </div>
            ) : (
              <button
                type="submit"
                disabled={busy}
                className="mt-3 rounded-xl bg-cyan px-5 py-2.5 font-semibold text-background transition hover:brightness-110 active:translate-y-px disabled:cursor-not-allowed disabled:opacity-60 disabled:hover:brightness-100"
              >
                {buttonLabel("followUp", "Send follow-up")}
              </button>
            )}
            <ThinkingStatus active={pending === "followUp"} />
          </form>

          <p className="mt-5 text-sm text-muted">
            AI answers can be wrong. Double-check anything important before relying on it.
          </p>
        </section>
      )}
    </div>
  );
}
