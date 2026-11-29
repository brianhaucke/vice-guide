// Plays Vicki's spoken answer from /api/voice/speak in one shared <audio>
// element. Based on the voice POC (app/spike/voice-poc/player.ts).
//
// The browser only ever sends the answer exactly as /api/ask returned it and
// the signed token from that response; the server derives and speaks the text.
//
// Where Media Source Extensions can take audio/mpeg (desktop browsers,
// Android Chrome, iOS 17.1+ via ManagedMediaSource) playback starts while the
// audio is still downloading. Otherwise the whole MP3 is downloaded first.
//
// iPhone/iPad: the first ~300-600 ms of audio is lost while iOS starts its
// audio output, so on both paths the MP3 gets ~300 ms of silent frames in
// front (see mp3-lead-in.ts). iOS also refuses play() outside a tap, and the
// answer arrives seconds after the player's last tap: unlock() plays a moment
// of silence inside the tap that stops recording, which lets this element
// play later. If iOS still refuses, onError reports "blocked" and resume(),
// called from a tap, starts the already-loaded audio.

import { Mp3LeadIn, silentMp3, withLeadIn } from "./mp3-lead-in";
import { isIOSDevice } from "./recorder";

const IOS_LEAD_IN_MS = 300;
const UNLOCK_MS = 300;

export type PlaybackMode = "ManagedMediaSource" | "MediaSource" | "blob";

export type SpeechRequest = { answer: string; token: string };

export type SpeechErrorKind = "blocked" | "expired" | "limit" | "busy" | "unavailable" | "failed";
export type SpeechError = { kind: SpeechErrorKind; message: string };

export type SpeechCallbacks = {
  onState: (state: "loading" | "playing" | "ended") => void;
  // Sent once the server responds: whether only the first part is spoken.
  onInfo?: (info: { truncated: boolean }) => void;
  onError: (error: SpeechError) => void;
};

type MediaSourceCtor = typeof MediaSource;

function streamingSource(): { ctor: MediaSourceCtor; mode: PlaybackMode } | null {
  const w = window as unknown as { ManagedMediaSource?: MediaSourceCtor; MediaSource?: MediaSourceCtor };
  if (w.ManagedMediaSource?.isTypeSupported("audio/mpeg")) return { ctor: w.ManagedMediaSource, mode: "ManagedMediaSource" };
  if (w.MediaSource?.isTypeSupported("audio/mpeg")) return { ctor: w.MediaSource, mode: "MediaSource" };
  return null;
}

// The body sent to /api/voice/speak: exactly the displayed answer and its
// token, nothing else. Exported for tests.
export function speechRequestBody(request: SpeechRequest): string {
  return JSON.stringify({ answer: request.answer, token: request.token });
}

// Maps a failed /api/voice/speak response to what the UI should offer.
export function speechErrorKind(status: number, code?: string): SpeechErrorKind {
  if (status === 410) return "expired";
  if (code === "play_limit") return "limit";
  if (status === 429) return "busy";
  if (status === 503 || status === 404) return "unavailable";
  return "failed";
}

async function responseError(response: Response): Promise<SpeechError> {
  let code: string | undefined;
  let message = "Couldn’t play Vicki’s voice.";
  try {
    const body = (await response.json()) as { error?: { code?: string; message?: string } };
    code = body.error?.code;
    if (body.error?.message) message = body.error.message;
  } catch {}
  return { kind: speechErrorKind(response.status, code), message };
}

export class SpeechPlayer {
  private audio: HTMLAudioElement;
  private abort: AbortController | null = null;
  private objectUrl: string | null = null;
  private generation = 0;
  private resumable: (() => void) | null = null;

  constructor(audio: HTMLAudioElement) {
    this.audio = audio;
    // Required for ManagedMediaSource on iOS (no AirPlay fallback source).
    audio.disableRemotePlayback = true;
  }

  get mode(): PlaybackMode {
    return streamingSource()?.mode ?? "blob";
  }

  // Call inside a tap (the one that stops recording). Plays a moment of
  // silence so iOS lets this element play the answer later without a tap.
  unlock() {
    this.stop();
    const generation = this.generation;
    this.objectUrl = URL.createObjectURL(new Blob([silentMp3(UNLOCK_MS)], { type: "audio/mpeg" }));
    this.audio.onplaying = () => {
      if (generation === this.generation) this.audio.pause();
    };
    this.audio.src = this.objectUrl;
    this.audio.play().catch(() => {});
  }

  // Starts Vicki speaking. Safe to call outside a tap; if the browser refuses,
  // onError gets { kind: "blocked" } and resume() (from a tap) plays it.
  speak(speech: SpeechRequest, callbacks: SpeechCallbacks) {
    this.stop();
    const generation = this.generation;
    const live = () => generation === this.generation;
    const abort = new AbortController();
    this.abort = abort;

    const source = streamingSource();
    const leadIn = isIOSDevice();
    callbacks.onState("loading");

    const audio = this.audio;
    audio.onplaying = () => live() && callbacks.onState("playing");
    audio.onended = () => live() && callbacks.onState("ended");
    audio.onerror = () => {
      if (!live()) return;
      this.stop();
      callbacks.onError({ kind: "failed", message: "This browser couldn’t play Vicki’s voice." });
    };

    const fail = (error: SpeechError) => {
      if (!live() || abort.signal.aborted) return;
      this.stop();
      callbacks.onError(error);
    };
    const tryPlay = () =>
      audio.play().then(
        () => {
          if (live()) this.resumable = null;
        },
        (error: unknown) => {
          if (!live()) return;
          if (error instanceof DOMException && error.name === "NotAllowedError") {
            // Keep the audio loaded (and downloading); a tap can start it.
            this.resumable = () => void tryPlay();
            callbacks.onError({ kind: "blocked", message: "Tap to hear Vicki." });
          } else if (!(error instanceof DOMException && error.name === "AbortError")) {
            fail({ kind: "failed", message: "This browser couldn’t play Vicki’s voice." });
          }
        },
      );

    const request = fetch("/api/voice/speak", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: speechRequestBody(speech),
      signal: abort.signal,
    }).then(async (response) => {
      if (!response.ok || !response.body) throw await responseError(response);
      if (live()) callbacks.onInfo?.({ truncated: response.headers.get("x-speech-truncated") === "1" });
      return response.body;
    });
    const failRequest = (error: unknown) =>
      fail(
        error && typeof error === "object" && "kind" in error
          ? (error as SpeechError)
          : { kind: "failed", message: "Couldn’t reach Vice Guide to play Vicki’s voice." },
      );

    if (source) {
      const mediaSource = new source.ctor();
      this.objectUrl = URL.createObjectURL(mediaSource);
      audio.src = this.objectUrl;
      tryPlay(); // resolves once data arrives
      const opened = new Promise<void>((resolve) => mediaSource.addEventListener("sourceopen", () => resolve(), { once: true }));
      Promise.all([request, opened])
        .then(async ([body]) => {
          const buffer = mediaSource.addSourceBuffer("audio/mpeg");
          const append = async (bytes: Uint8Array<ArrayBuffer>) => {
            if (!bytes.length || !live()) return;
            const done = new Promise<void>((resolve) => buffer.addEventListener("updateend", () => resolve(), { once: true }));
            buffer.appendBuffer(bytes);
            await done;
          };
          const silence = leadIn ? new Mp3LeadIn(IOS_LEAD_IN_MS) : null;
          if (silence) buffer.mode = "sequence"; // silence and speech play back to back
          const reader = body.getReader();
          for (;;) {
            const { done, value } = await reader.read();
            if (done || !live()) break;
            await append(silence ? silence.push(value) : value);
          }
          if (silence) await append(silence.flush());
          if (live() && mediaSource.readyState === "open") mediaSource.endOfStream();
        })
        .catch(failRequest);
    } else {
      request
        .then((body) => new Response(body).arrayBuffer())
        .then((buffer) => {
          if (!live()) return;
          const bytes = new Uint8Array(buffer);
          const mp3 = leadIn ? withLeadIn(bytes, IOS_LEAD_IN_MS) : bytes;
          this.objectUrl = URL.createObjectURL(new Blob([mp3], { type: "audio/mpeg" }));
          audio.src = this.objectUrl;
          return tryPlay();
        })
        .catch(failRequest);
    }
  }

  // From a tap, after onError reported "blocked": plays the loaded answer.
  // Returns false when there's nothing loaded to resume.
  resume(): boolean {
    const resume = this.resumable;
    if (!resume) return false;
    this.resumable = null;
    resume();
    return true;
  }

  // Silences playback at once and cancels any download still in flight.
  stop() {
    this.generation += 1;
    this.resumable = null;
    this.abort?.abort();
    this.abort = null;
    this.audio.onplaying = this.audio.onended = this.audio.onerror = null;
    this.audio.pause();
    this.audio.removeAttribute("src");
    this.audio.load();
    if (this.objectUrl) URL.revokeObjectURL(this.objectUrl);
    this.objectUrl = null;
  }
}
