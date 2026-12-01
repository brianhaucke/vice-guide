"use client";

import { useEffect, useReducer, useRef, useState, useSyncExternalStore } from "react";

import type { SpeechGrant } from "@/lib/counselor/shared";
import { SpeechPlayer, type SpeechError, type SpeechRequest } from "@/lib/voice/browser/player";
import { RecorderError, TapRecorder, canRecord } from "@/lib/voice/browser/recorder";
import { WavConversionError, canConvertToWav, recordingToWav } from "@/lib/voice/browser/to-wav";
import { initialVoiceState, voiceReducer, type SpeechStatus, type VoiceTarget } from "@/lib/voice/browser/voice-turn";
import { WAV_CONTENT_TYPE } from "@/lib/voice/wav";

export type { VoiceTarget } from "@/lib/voice/browser/voice-turn";

// What the composer gives the hook. `submit` is the composer's own
// submitQuestion: voice questions take exactly the same path as typed ones.
type Options = {
  submit: (target: VoiceTarget, text: string) => Promise<{ id: number; text: string; speech?: SpeechGrant } | null>;
  // The transcript is about to be asked: show it in that form's field.
  onTranscript: (target: VoiceTarget, text: string) => void;
  onError: (target: VoiceTarget, message: string) => void;
  // Cancels the /api/ask request in flight, if any.
  cancelAsk: () => void;
};

const NETWORK_ERROR = "Couldn’t reach Vice Guide. Check your connection and try again.";
const NOTHING_HEARD = "Didn’t catch that. Try again closer to the mic, or type your question.";

const SPEECH_STATUS: Record<SpeechError["kind"], SpeechStatus> = {
  blocked: "blocked",
  expired: "expired",
  limit: "limit",
  busy: "busy",
  unavailable: "unavailable",
  failed: "failed",
};

const noSubscribe = () => () => {};

export function useVoiceTurn(options: Options) {
  const [state, dispatch] = useReducer(voiceReducer, initialVoiceState);
  // Seconds until transcription can be tried again after a 429.
  const [cooldown, setCooldown] = useState(0);
  // Whether this browser can record: false on the server and on first render,
  // so the markup matches until the client takes over.
  const supported = useSyncExternalStore(noSubscribe, canRecord, () => false);

  const audioRef = useRef<HTMLAudioElement>(null);
  const optionsRef = useRef(options);
  const turnRef = useRef<{ id: number; controller: AbortController | null }>({ id: 0, controller: null });
  const recorderRef = useRef<TapRecorder | null>(null);
  const playerRef = useRef<SpeechPlayer | null>(null);
  // The answer the current turn speaks, kept for "Tap to hear" and "Try again".
  const answerRef = useRef<{ turn: number; request: SpeechRequest } | null>(null);
  const phaseRef = useRef(state.phase);
  // The latest cancel/stopSpeaking, for the page-hide listeners.
  const cancelRef = useRef(cancel);
  const stopSpeakingRef = useRef(stopSpeaking);

  useEffect(() => {
    optionsRef.current = options;
    phaseRef.current = state.phase;
    cancelRef.current = cancel;
    stopSpeakingRef.current = stopSpeaking;
  });

  useEffect(() => {
    if (cooldown <= 0) return;
    const timer = setTimeout(() => setCooldown((seconds) => seconds - 1), 1000);
    return () => clearTimeout(timer);
  }, [cooldown]);

  const isCurrent = (turn: number) => turnRef.current.id === turn;

  function player(): SpeechPlayer | null {
    if (!playerRef.current && audioRef.current) playerRef.current = new SpeechPlayer(audioRef.current);
    return playerRef.current;
  }

  // Ends whatever is happening (recording, requests, audio) and returns a
  // new turn number. Anything still running for an older turn is ignored.
  function supersede(): number {
    turnRef.current.controller?.abort();
    recorderRef.current?.cancel();
    recorderRef.current = null;
    playerRef.current?.stop();
    answerRef.current = null;
    turnRef.current = { id: turnRef.current.id + 1, controller: new AbortController() };
    return turnRef.current.id;
  }

  function fail(turn: number, target: VoiceTarget, message: string) {
    if (!isCurrent(turn)) return;
    optionsRef.current.onError(target, message);
    dispatch({ type: "end", turn });
  }

  function speakAnswer(turn: number, request: SpeechRequest) {
    const speech = player();
    if (!speech) return;
    answerRef.current = { turn, request };
    speech.speak(request, {
      onState: (status) => isCurrent(turn) && dispatch({ type: "speech", turn, status }),
      onInfo: ({ truncated }) => truncated && isCurrent(turn) && dispatch({ type: "truncated", turn }),
      onError: (error) =>
        isCurrent(turn) && dispatch({ type: "speech", turn, status: SPEECH_STATUS[error.kind], message: error.message }),
    });
  }

  // Mic tap. Starts a new turn (stopping Vicki if she's speaking) and runs it:
  // record → convert to WAV → transcribe → ask (the composer's own path) → speak.
  async function start(target: VoiceTarget) {
    const turn = supersede();
    const signal = turnRef.current.controller!.signal;
    dispatch({ type: "start", turn, target });
    // Checked before the mic opens, so nothing is recorded that can't be sent.
    if (!canConvertToWav()) return fail(turn, target, new WavConversionError("unsupported").message);

    const recorder = new TapRecorder();
    recorderRef.current = recorder;
    let recording;
    try {
      const { done } = await recorder.start({ onTick: (seconds) => isCurrent(turn) && dispatch({ type: "tick", turn, seconds }) });
      recording = await done;
    } catch (error) {
      return fail(turn, target, error instanceof RecorderError ? error.message : "Couldn’t record. Please try again.");
    }
    if (!recording || !isCurrent(turn)) return;
    recorderRef.current = null;
    dispatch({ type: "recorded", turn });

    // The server accepts only 16 kHz mono 16-bit WAV (see lib/voice/wav.ts).
    let upload: Blob;
    try {
      upload = await recordingToWav(recording);
    } catch (error) {
      return fail(turn, target, error instanceof WavConversionError ? error.message : new WavConversionError("decode").message);
    }
    if (!isCurrent(turn)) return;

    let text: string;
    try {
      const response = await fetch("/api/voice/transcribe", {
        method: "POST",
        headers: { "content-type": WAV_CONTENT_TYPE },
        body: upload,
        signal,
      });
      const body = (await response.json().catch(() => null)) as {
        text?: string;
        error?: { code?: string; message?: string; retryAfterSeconds?: number };
      } | null;
      if (!isCurrent(turn)) return;
      if (!response.ok) {
        if (response.status === 429) setCooldown(Math.min(body?.error?.retryAfterSeconds ?? 30, 600));
        return fail(turn, target, body?.error?.message ?? "Couldn’t understand that recording. Please try again.");
      }
      text = (body?.text ?? "").trim();
    } catch {
      return fail(turn, target, NETWORK_ERROR);
    }
    if (!text) return fail(turn, target, NOTHING_HEARD);

    optionsRef.current.onTranscript(target, text);
    dispatch({ type: "transcribed", turn });
    const message = await optionsRef.current.submit(target, text);
    if (!isCurrent(turn)) return;
    if (!message) return dispatch({ type: "end", turn });

    dispatch({ type: "answered", turn, messageId: message.id, canSpeak: Boolean(message.speech) });
    if (message.speech) speakAnswer(turn, { answer: message.text, token: message.speech.token });
  }

  // Mic tap while recording. Also unlocks audio for the answer on iPhone:
  // this is the last tap before Vicki speaks.
  function stop() {
    recorderRef.current?.stop();
    player()?.unlock();
  }

  // Cancel button, or "Start a new question": ends the turn at any stage.
  function cancel() {
    if (phaseRef.current === "asking") optionsRef.current.cancelAsk();
    const turn = supersede();
    dispatch({ type: "cancel", turn });
  }

  function stopSpeaking() {
    playerRef.current?.stop();
    dispatch({ type: "stopSpeech", turn: turnRef.current.id });
  }

  // "Tap to hear Vicki" and "Try again". Runs inside the tap, so iOS allows it.
  function playAnswer() {
    const answer = answerRef.current;
    if (!answer || !isCurrent(answer.turn)) return;
    if (player()?.resume()) return;
    speakAnswer(answer.turn, answer.request);
  }

  // Leaving the page, or switching apps: release the mic, stop the audio.
  useEffect(() => {
    const onHidden = () => {
      if (document.visibilityState !== "hidden") return;
      if (phaseRef.current === "recording") cancelRef.current();
      else if (phaseRef.current === "speaking") stopSpeakingRef.current();
    };
    const onPageHide = () => cancelRef.current();
    document.addEventListener("visibilitychange", onHidden);
    window.addEventListener("pagehide", onPageHide);
    return () => {
      document.removeEventListener("visibilitychange", onHidden);
      window.removeEventListener("pagehide", onPageHide);
      cancelRef.current();
    };
  }, []);
  return { state, supported, cooldown, audioRef, start, stop, cancel, stopSpeaking, playAnswer };
}
