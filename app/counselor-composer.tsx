"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import {
  HELP_MODES,
  SUGGESTED_QUESTIONS,
  createMockReply,
  getModeLabel,
  type ConversationMessage,
  type HelpMode,
  type SuggestedQuestion,
} from "./mock-counselor";

type Conversation = {
  game: string;
  messages: ConversationMessage[];
};

type ComposerErrors = {
  game: boolean;
  question: boolean;
};

const NO_ERRORS: ComposerErrors = { game: false, question: false };

const fieldClass =
  "w-full rounded-xl border bg-background px-4 py-3 text-base text-foreground placeholder:text-muted/80 transition-colors hover:border-grape/60 focus:border-lime";

function getErrorMessage(errors: ComposerErrors): string | null {
  if (errors.game && errors.question) {
    return "Tell us which game you’re playing and what you’re stuck on, and we’ll take it from there.";
  }
  if (errors.game) {
    return "Which game are you playing? Add a title so the counselor knows where you are.";
  }
  if (errors.question) {
    return "What are you stuck on? Add a short question to get started.";
  }
  return null;
}

export default function CounselorComposer() {
  const [game, setGame] = useState("");
  const [question, setQuestion] = useState("");
  const [mode, setMode] = useState<HelpMode>("quick");
  const [errors, setErrors] = useState<ComposerErrors>(NO_ERRORS);
  const [conversation, setConversation] = useState<Conversation | null>(null);
  const [conversationCount, setConversationCount] = useState(0);
  const [followUp, setFollowUp] = useState("");
  const [followUpError, setFollowUpError] = useState(false);

  const gameRef = useRef<HTMLInputElement>(null);
  const questionRef = useRef<HTMLTextAreaElement>(null);
  const followUpRef = useRef<HTMLTextAreaElement>(null);
  const responseHeadingRef = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    if (conversationCount > 0) {
      responseHeadingRef.current?.focus();
    }
  }, [conversationCount]);

  const errorMessage = getErrorMessage(errors);

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmedGame = game.trim();
    const trimmedQuestion = question.trim();
    const nextErrors = { game: !trimmedGame, question: !trimmedQuestion };
    setErrors(nextErrors);

    if (nextErrors.game) {
      gameRef.current?.focus();
      return;
    }
    if (nextErrors.question) {
      questionRef.current?.focus();
      return;
    }

    setConversation({
      game: trimmedGame,
      messages: [
        { id: 1, role: "player", text: trimmedQuestion },
        { id: 2, ...createMockReply(trimmedGame, mode, false) },
      ],
    });
    setConversationCount((count) => count + 1);
    setFollowUp("");
    setFollowUpError(false);
  }

  function handleFollowUp(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!conversation) return;

    const text = followUp.trim();
    if (!text) {
      setFollowUpError(true);
      followUpRef.current?.focus();
      return;
    }

    const nextId = conversation.messages.length + 1;
    setConversation({
      ...conversation,
      messages: [
        ...conversation.messages,
        { id: nextId, role: "player", text },
        { id: nextId + 1, ...createMockReply(conversation.game, mode, true) },
      ],
    });
    setFollowUp("");
    setFollowUpError(false);
  }

  function handleReset() {
    setGame("");
    setQuestion("");
    setMode("quick");
    setErrors(NO_ERRORS);
    setConversation(null);
    setFollowUp("");
    setFollowUpError(false);
    gameRef.current?.focus();
  }

  function applySuggestion(suggestion: SuggestedQuestion) {
    if (suggestion.game) {
      setGame(suggestion.game);
    }
    setQuestion(suggestion.question);
    setErrors((current) => ({
      game: current.game && !suggestion.game,
      question: false,
    }));
    questionRef.current?.focus();
  }

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_20rem] lg:items-start">
      <div className="min-w-0">
        <form
          onSubmit={handleSubmit}
          noValidate
          aria-labelledby="composer-heading"
          className="pixel-corners rounded-2xl border border-line bg-panel p-5 sm:p-7"
        >
          <h2 id="composer-heading" className="text-xl font-semibold sm:text-2xl">
            What can we help you with?
          </h2>

          <div className="mt-5 space-y-5">
            <div>
              <label htmlFor="game-title" className="block font-medium">
                Game title
              </label>
              <input
                ref={gameRef}
                id="game-title"
                name="game"
                type="text"
                autoComplete="off"
                placeholder="Which game are you playing?"
                value={game}
                onChange={(event) => {
                  setGame(event.target.value);
                  if (errors.game) setErrors({ ...errors, game: false });
                }}
                aria-invalid={errors.game || undefined}
                aria-describedby={errors.game ? "composer-error" : undefined}
                className={`${fieldClass} mt-2 ${errors.game ? "border-rose-300" : "border-line"}`}
              />
            </div>

            <div>
              <label htmlFor="question" className="block font-medium">
                Your question
              </label>
              <textarea
                ref={questionRef}
                id="question"
                name="question"
                rows={4}
                placeholder="What are you stuck on?"
                value={question}
                onChange={(event) => {
                  setQuestion(event.target.value);
                  if (errors.question) setErrors({ ...errors, question: false });
                }}
                aria-invalid={errors.question || undefined}
                aria-describedby={errors.question ? "composer-error" : undefined}
                className={`${fieldClass} mt-2 resize-y ${errors.question ? "border-rose-300" : "border-line"}`}
              />
            </div>

            <fieldset>
              <legend className="font-medium">How should we help?</legend>
              <div className="mt-2 grid gap-3 sm:grid-cols-3">
                {HELP_MODES.map((option) => (
                  <label
                    key={option.value}
                    className="group flex cursor-pointer flex-col gap-1 rounded-xl border border-line bg-background p-4 transition-colors hover:border-grape/70 has-checked:border-lime has-checked:bg-lime/10 has-focus-visible:outline-2 has-focus-visible:outline-offset-3 has-focus-visible:outline-lime"
                  >
                    <input
                      type="radio"
                      name="help-mode"
                      value={option.value}
                      checked={mode === option.value}
                      onChange={() => setMode(option.value)}
                      className="sr-only"
                    />
                    <span className="flex items-center gap-2 font-semibold">
                      <span
                        aria-hidden="true"
                        className="size-3.5 shrink-0 rounded-[3px] border-2 border-muted group-has-checked:border-lime group-has-checked:bg-lime"
                      />
                      {option.label}
                    </span>
                    <span className="text-sm text-muted">{option.description}</span>
                  </label>
                ))}
              </div>
            </fieldset>
          </div>

          {errorMessage && (
            <p
              id="composer-error"
              role="alert"
              className="mt-5 rounded-xl border border-rose-300/40 bg-rose-300/10 px-4 py-3 text-sm text-rose-100"
            >
              {errorMessage}
            </p>
          )}

          <div className="mt-6 flex flex-col gap-3 sm:flex-row sm:items-center">
            <button
              type="submit"
              className="rounded-xl bg-lime px-6 py-3 font-semibold text-background transition-colors hover:bg-lime/85 active:translate-y-px"
            >
              Ask Game Counselor
            </button>
            <button
              type="button"
              onClick={handleReset}
              className="rounded-xl border border-line px-5 py-3 font-medium text-foreground transition-colors hover:border-grape/70 hover:bg-panel-raised"
            >
              Clear and start over
            </button>
          </div>
          <p className="mt-4 text-sm text-muted">
            This prototype uses sample responses written ahead of time. Nothing you type is sent
            anywhere.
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
                  Demo conversation
                </p>
                <h2
                  id="response-heading"
                  ref={responseHeadingRef}
                  tabIndex={-1}
                  className="mt-1 break-words text-xl font-semibold sm:text-2xl"
                >
                  {conversation.game}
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
                          Demo response
                        </span>
                        <span className="rounded-md bg-grape/15 px-2 py-0.5 text-xs font-medium text-grape">
                          {getModeLabel(message.mode)}
                        </span>
                      </div>
                      <p className="mt-3">{message.intro}</p>
                      {message.body && <p className="mt-2 text-foreground/90">{message.body}</p>}
                      {message.list?.style === "steps" && (
                        <ol className="mt-3 list-decimal space-y-2 pl-6 marker:font-mono marker:text-lime">
                          {message.list.items.map((item) => (
                            <li key={item}>{item}</li>
                          ))}
                        </ol>
                      )}
                      {message.list?.style === "tips" && (
                        <ul className="mt-3 list-[square] space-y-2 pl-6 marker:text-lime">
                          {message.list.items.map((item) => (
                            <li key={item}>{item}</li>
                          ))}
                        </ul>
                      )}
                    </li>
                  ),
                )}
              </ol>
            </div>

            <form onSubmit={handleFollowUp} noValidate className="mt-6 border-t border-line pt-5">
              <label htmlFor="follow-up" className="block font-medium">
                Ask a follow-up
              </label>
              <p id="follow-up-hint" className="mt-1 text-sm text-muted">
                Replies use your selected help mode: {getModeLabel(mode)}.
              </p>
              <textarea
                ref={followUpRef}
                id="follow-up"
                name="follow-up"
                rows={2}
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
              <button
                type="submit"
                className="mt-3 rounded-xl bg-grape px-5 py-2.5 font-semibold text-background transition-colors hover:bg-grape/85 active:translate-y-px"
              >
                Send follow-up
              </button>
            </form>

            <p className="mt-5 text-sm text-muted">
              Demo responses are general sample text. They aren’t researched and don’t describe
              any specific game.
            </p>
          </section>
        )}
      </div>

      <aside aria-labelledby="suggestions-heading" className="min-w-0">
        <h2 id="suggestions-heading" className="text-lg font-semibold">
          Not sure where to start?
        </h2>
        <p className="mt-1 text-sm text-muted">
          Try a sample question. The game titles are made up for this demo.
        </p>
        <ul className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-1">
          {SUGGESTED_QUESTIONS.map((suggestion) => (
            <li key={suggestion.question}>
              <button
                type="button"
                onClick={() => applySuggestion(suggestion)}
                className="flex h-full w-full flex-col items-start gap-2 rounded-xl border border-line bg-panel p-4 text-left transition-colors hover:border-grape/70 hover:bg-panel-raised"
              >
                <span className="rounded-md bg-grape/15 px-2 py-0.5 font-mono text-xs font-semibold uppercase tracking-wider text-grape">
                  {suggestion.genre}
                </span>
                <span className="font-medium">{suggestion.question}</span>
                <span className="text-sm text-muted">
                  {suggestion.game ?? "Keeps your current game"}
                </span>
              </button>
            </li>
          ))}
        </ul>
      </aside>
    </div>
  );
}
