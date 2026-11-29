"use client";

import type { ReactNode } from "react";

import type { SpeechView } from "@/lib/voice/browser/voice-turn";

// Presentation only: the voice controls for the composer. Behaviour lives in
// use-voice-turn.ts. Everything here carries data-voice so it's easy to find.

function MicIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className="size-5">
      <rect x="9" y="3" width="6" height="11" rx="3" />
      <path d="M5 11a7 7 0 0 0 14 0M12 18v3" />
    </svg>
  );
}

function formatSeconds(seconds: number) {
  const whole = Math.floor(seconds);
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
}

type MicButtonProps = {
  // "idle" for this form, or the voice stage when this form's turn is active.
  stage: "idle" | "recording" | "transcribing" | "asking";
  seconds: number;
  disabled: boolean;
  cooldown: number;
  label: string;
  onStart: () => void;
  onStop: () => void;
  className?: string;
};

export function MicButton({ stage, seconds, disabled, cooldown, label, onStart, onStop, className = "" }: MicButtonProps) {
  const recording = stage === "recording";
  const working = stage === "transcribing" || stage === "asking";
  const ariaLabel = recording
    ? `Stop recording (${formatSeconds(seconds)})`
    : cooldown > 0
      ? `${label} (try again in ${cooldown}s)`
      : label;

  return (
    <button
      type="button"
      data-voice="mic"
      data-stage={stage}
      // While its question is being transcribed or asked, the button is only
      // aria-disabled, so keyboard focus stays on it instead of being dropped.
      onClick={recording ? onStop : working ? undefined : onStart}
      disabled={!recording && !working && (disabled || cooldown > 0)}
      aria-disabled={working || undefined}
      aria-label={ariaLabel}
      title={cooldown > 0 ? `Voice questions can be tried again in ${cooldown}s` : ariaLabel}
      className={`vg-mic relative grid shrink-0 place-items-center rounded-xl border transition-colors disabled:cursor-not-allowed disabled:opacity-60 aria-disabled:cursor-not-allowed ${
        recording
          ? "vg-mic-recording border-red-400 bg-red-500/15 text-red-200"
          : "border-line text-foreground hover:border-cyan/60 hover:bg-panel-raised"
      } ${working ? "vg-mic-working" : ""} ${className}`}
    >
      {recording ? <span aria-hidden="true" className="size-3.5 rounded-[3px] bg-red-300" /> : <MicIcon />}
    </button>
  );
}

// The line under a field while its voice question is being recorded or
// transcribed, with a Cancel button.
export function VoiceStatusBar({
  stage,
  seconds,
  maxSeconds,
  onCancel,
}: {
  stage: "recording" | "transcribing" | "asking";
  seconds: number;
  maxSeconds: number;
  onCancel: () => void;
}) {
  const left = Math.max(0, Math.ceil(maxSeconds - seconds));
  return (
    <div data-voice="status" className="mt-2 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-sm">
      <p aria-hidden="true" className="flex items-center gap-2 text-muted">
        {stage === "recording" ? (
          <>
            <span className="vg-rec-dot size-2 rounded-full bg-red-400" />
            <span className="font-mono text-foreground">{formatSeconds(seconds)}</span>
            <span>Listening… tap the stop button when you’re done{left <= 10 ? ` (${left}s left)` : ""}.</span>
          </>
        ) : stage === "transcribing" ? (
          <span>Transcribing your question…</span>
        ) : (
          <span>Asking Vicki…</span>
        )}
      </p>
      <button
        type="button"
        onClick={onCancel}
        className="rounded-lg px-2 py-1 font-medium text-muted transition-colors hover:bg-panel-raised hover:text-foreground"
      >
        Cancel
      </button>
    </div>
  );
}

// Under a counselor answer: what's happening with Vicki reading it aloud.
export function SpeechNotice({
  speech,
  onStop,
  onPlay,
}: {
  speech: SpeechView;
  onStop: () => void;
  onPlay: () => void;
}) {
  const { status, truncated, message } = speech;
  const small = "text-sm text-muted";
  const action =
    "rounded-lg border border-line px-3 py-1.5 text-sm font-medium transition-colors hover:border-cyan/60 hover:bg-panel-raised";

  let body: ReactNode = null;
  if (status === "loading" || status === "playing") {
    body = (
      <>
        <span className="flex items-center gap-2 text-sm text-cyan">
          <span aria-hidden="true" className={`vg-speaking ${status === "playing" ? "vg-speaking-on" : ""}`}>
            <span />
            <span />
            <span />
          </span>
          {status === "playing" ? "Vicki is speaking" : "Vicki is getting ready…"}
        </span>
        <button type="button" onClick={onStop} className={action}>
          Stop
        </button>
      </>
    );
  } else if (status === "blocked") {
    body = (
      <button type="button" onClick={onPlay} className={`${action} border-cyan/60 text-cyan`}>
        ▶ Tap to hear Vicki
      </button>
    );
  } else if (status === "failed" || status === "busy") {
    body = (
      <>
        <span className={small}>{status === "busy" ? message : "Couldn’t play Vicki’s voice."}</span>
        <button type="button" onClick={onPlay} className={action}>
          Try again
        </button>
      </>
    );
  } else if (status === "expired" || status === "limit") {
    body = <span className={small}>{message}</span>;
  } else if (status === "unavailable" || status === "no_voice") {
    body = <span className={small}>Vicki’s voice isn’t available right now. The answer is on screen.</span>;
  }

  if (!body && !truncated) return null;
  return (
    <div data-voice="speech" className="mt-3 space-y-2">
      {body && <div className="flex flex-wrap items-center gap-x-3 gap-y-2">{body}</div>}
      {truncated && <p className={small}>Vicki read the first part. The full answer is on screen.</p>}
    </div>
  );
}
