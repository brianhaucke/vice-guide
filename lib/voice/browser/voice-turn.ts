// The voice turn as pure state: what stage a voice question is at, and what's
// happening with Vicki's spoken answer. No browser APIs, so it can be tested.
//
// Every event carries the turn it belongs to. Events from an older turn are
// ignored, so a late transcript, answer or audio callback can never change the
// screen after the player has moved on (new question, cancel, reset).

export type VoiceTarget = "question" | "followUp";

export type VoicePhase = "idle" | "recording" | "transcribing" | "asking" | "speaking";

// "no_voice": the answer came without a speech grant (voice off on the server).
export type SpeechStatus =
  | "loading"
  | "playing"
  | "blocked"
  | "ended"
  | "stopped"
  | "failed"
  | "busy"
  | "expired"
  | "limit"
  | "unavailable"
  | "no_voice";

export type SpeechView = { messageId: number; status: SpeechStatus; truncated: boolean; message?: string };

export type VoiceState = {
  turn: number;
  phase: VoicePhase;
  target: VoiceTarget | null;
  seconds: number;
  speech: SpeechView | null;
};

export const initialVoiceState: VoiceState = { turn: 0, phase: "idle", target: null, seconds: 0, speech: null };

export type VoiceEvent =
  // A mic tap: a new, newer turn starts recording.
  | { type: "start"; turn: number; target: VoiceTarget }
  | { type: "tick"; turn: number; seconds: number }
  | { type: "recorded"; turn: number }
  | { type: "transcribed"; turn: number }
  | { type: "answered"; turn: number; messageId: number; canSpeak: boolean }
  | { type: "speech"; turn: number; status: SpeechStatus; message?: string }
  | { type: "truncated"; turn: number }
  // Back to idle at the end of a turn that won't be spoken (an error, or no
  // answer). Keeps the turn number.
  | { type: "end"; turn: number }
  // Cancel or reset: a newer turn that does nothing, so everything older is
  // ignored from now on.
  | { type: "cancel"; turn: number }
  | { type: "stopSpeech"; turn: number };

// Statuses during which audio is loading or playing, or waiting for a tap.
const SPEAKING: SpeechStatus[] = ["loading", "playing", "blocked"];

export function voiceReducer(state: VoiceState, event: VoiceEvent): VoiceState {
  if (event.type === "start") {
    if (event.turn <= state.turn) return state;
    return { turn: event.turn, phase: "recording", target: event.target, seconds: 0, speech: null };
  }
  if (event.type === "cancel") {
    if (event.turn < state.turn) return state;
    return { ...initialVoiceState, turn: event.turn };
  }
  if (event.turn !== state.turn) return state;

  switch (event.type) {
    case "tick":
      return state.phase === "recording" ? { ...state, seconds: event.seconds } : state;
    case "recorded":
      return state.phase === "recording" ? { ...state, phase: "transcribing" } : state;
    case "transcribed":
      return state.phase === "transcribing" ? { ...state, phase: "asking" } : state;
    case "answered":
      if (state.phase !== "asking") return state;
      return event.canSpeak
        ? { ...state, phase: "speaking", speech: { messageId: event.messageId, status: "loading", truncated: false } }
        : { ...state, phase: "idle", speech: { messageId: event.messageId, status: "no_voice", truncated: false } };
    case "speech":
      if (!state.speech) return state;
      return {
        ...state,
        phase: SPEAKING.includes(event.status) ? "speaking" : "idle",
        speech: { ...state.speech, status: event.status, message: event.message },
      };
    case "truncated":
      return state.speech ? { ...state, speech: { ...state.speech, truncated: true } } : state;
    case "stopSpeech":
      if (!state.speech || !SPEAKING.includes(state.speech.status)) return state;
      return { ...state, phase: "idle", speech: { ...state.speech, status: "stopped" } };
    case "end":
      return { ...state, phase: "idle", seconds: 0 };
  }
}

// What screen readers hear for the voice stages the composer doesn't already
// announce ("Vicki is thinking…" covers asking).
export function voiceStatusText(state: VoiceState): string {
  if (state.phase === "recording") return "Recording. Tap stop when you’re done.";
  if (state.phase === "transcribing") return "Transcribing your question…";
  if (state.speech?.status === "playing") return "Vicki is speaking.";
  if (state.speech?.status === "blocked") return "Tap to hear Vicki’s answer.";
  return "";
}
