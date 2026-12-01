// One tap-to-talk recording with MediaRecorder. Copied from the voice POC
// (app/spike/voice-poc/recorder.ts), plus a hard time limit and a tick
// callback for the on-screen timer. The mic opens on start(), the whole
// recording is collected as one blob (no timeslice), and the mic tracks are
// stopped as soon as recording ends, however it ends.

// WebM/Opus only. The recording is converted to WAV in the browser before
// upload (lib/voice/browser/to-wav.ts), and WebM is the format every tested
// browser (Chrome, Safari on Mac, Safari on iPhone) both records and decodes.
// Safari can't decode its own MP4 recordings, so there is deliberately no MP4
// or browser-default fallback: a browser without WebM recording gets an error.
const CANDIDATE_TYPES = ["audio/webm;codecs=opus", "audio/webm"];

// Base types a finished recording may report.
export const RECORDABLE_TYPES = ["audio/webm", "video/webm"];

export const MAX_RECORDING_SECONDS = 60;

// `autoStopped` is true when the time limit ended the recording rather than a
// tap (so no tap was available to unlock audio playback on iPhone).
export type Recording = { blob: Blob; type: string; seconds: number; autoStopped: boolean };

export type RecorderErrorCode = "insecure" | "unsupported" | "denied" | "no_mic" | "busy" | "format" | "failed";

export class RecorderError extends Error {
  code: RecorderErrorCode;
  constructor(code: RecorderErrorCode, message: string) {
    super(message);
    this.code = code;
  }
}

// The MIME type to record with: a WebM type, "" when this browser has
// MediaRecorder but can't record WebM, or null when it can't record at all.
export function supportedRecordingType(): string | null {
  if (typeof MediaRecorder === "undefined") return null;
  return CANDIDATE_TYPES.find((type) => MediaRecorder.isTypeSupported(type)) ?? "";
}

const FORMAT_MESSAGE = "This browser can’t record in a format Vicki understands. You can type your question instead.";

// Whether the mic button can work here: a secure page with getUserMedia and
// MediaRecorder. Only call in the browser.
export function canRecord(): boolean {
  return window.isSecureContext && Boolean(navigator.mediaDevices?.getUserMedia) && supportedRecordingType() !== null;
}

export function isIOSDevice(): boolean {
  const ua = navigator.userAgent;
  return /iPhone|iPad|iPod/.test(ua) || (ua.includes("Macintosh") && navigator.maxTouchPoints > 1);
}

function micError(error: unknown): RecorderError {
  const name = error instanceof DOMException ? error.name : "";
  if (name === "NotAllowedError" || name === "SecurityError") {
    const fix = isIOSDevice()
      ? "In Safari, tap aA, then Website Settings, and set Microphone to Allow."
      : "Allow microphone access for this site in your browser settings.";
    return new RecorderError("denied", `Microphone access is off for this site. ${fix} Then try again, or type your question.`);
  }
  if (name === "NotFoundError" || name === "OverconstrainedError") {
    return new RecorderError("no_mic", "No microphone was found. You can type your question instead.");
  }
  if (name === "NotReadableError" || name === "AbortError") {
    return new RecorderError("busy", "The microphone is being used by another app. Close it and try again.");
  }
  return new RecorderError("failed", "Couldn’t start the microphone. Please try again, or type your question.");
}

type StartOptions = {
  maxSeconds?: number;
  // Called about four times a second with the elapsed recording time.
  onTick?: (seconds: number) => void;
};

export class TapRecorder {
  private stream: MediaStream | null = null;
  private recorder: MediaRecorder | null = null;
  private chunks: Blob[] = [];
  private startedAt = 0;
  private timer: ReturnType<typeof setInterval> | null = null;
  private finish: ((recording: Recording | null) => void) | null = null;
  private failure: ((error: RecorderError) => void) | null = null;
  private discard = false;
  private autoStopped = false;

  get micLive(): boolean {
    return this.stream?.getAudioTracks().some((track) => track.readyState === "live") ?? false;
  }

  // Asks for the mic (the permission prompt appears here, on the user's tap)
  // and starts recording. `done` resolves with the recording once stop() is
  // called or the time limit is reached, or null if cancel() was called.
  // (Wrapped in an object because an async function would otherwise flatten
  // the inner promise.)
  async start(options: StartOptions = {}): Promise<{ done: Promise<Recording | null> }> {
    const maxSeconds = options.maxSeconds ?? MAX_RECORDING_SECONDS;
    if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
      throw new RecorderError("insecure", "Voice questions need a secure (https) connection.");
    }
    const preferred = supportedRecordingType();
    if (preferred === null) throw new RecorderError("unsupported", "This browser can’t record audio. You can type your question instead.");
    // Checked before asking for the mic, so no permission prompt is wasted.
    if (!preferred) throw new RecorderError("format", FORMAT_MESSAGE);

    this.discard = false;
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      });
    } catch (error) {
      throw micError(error);
    }
    // cancel() was called while the permission prompt was open.
    if (this.discard) {
      this.releaseMic();
      return { done: Promise.resolve(null) };
    }

    let recorder: MediaRecorder;
    try {
      recorder = new MediaRecorder(this.stream, { mimeType: preferred });
    } catch {
      this.releaseMic();
      throw new RecorderError("format", FORMAT_MESSAGE);
    }
    this.recorder = recorder;
    this.chunks = [];
    this.autoStopped = false;

    const done = new Promise<Recording | null>((resolve, reject) => {
      this.finish = resolve;
      this.failure = reject;
    });
    recorder.ondataavailable = (event) => {
      if (event.data.size > 0) this.chunks.push(event.data);
    };
    recorder.onerror = () => {
      this.cleanup();
      this.failure?.(new RecorderError("failed", "Recording stopped unexpectedly. Please try again."));
    };
    recorder.onstop = () => {
      this.cleanup();
      const seconds = (performance.now() - this.startedAt) / 1000;
      if (this.discard) return this.finish?.(null);
      const type = recorder.mimeType || preferred;
      const base = type.split(";")[0].trim().toLowerCase();
      if (!RECORDABLE_TYPES.includes(base)) {
        return this.failure?.(new RecorderError("format", "This browser recorded in a format Vicki can’t read. You can type your question instead."));
      }
      this.finish?.({ blob: new Blob(this.chunks, { type }), type, seconds, autoStopped: this.autoStopped });
    };

    recorder.start(); // no timeslice: one blob when stopped
    this.startedAt = performance.now();
    this.timer = setInterval(() => {
      const seconds = (performance.now() - this.startedAt) / 1000;
      options.onTick?.(Math.min(seconds, maxSeconds));
      if (seconds >= maxSeconds && recorder.state === "recording") {
        this.autoStopped = true;
        recorder.stop();
      }
    }, 250);
    return { done };
  }

  stop() {
    if (this.recorder?.state === "recording") this.recorder.stop();
    else this.cleanup();
  }

  // Ends the recording and throws it away. Safe to call at any point,
  // including while the permission prompt is still open.
  cancel() {
    this.discard = true;
    this.stop();
  }

  private cleanup() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.releaseMic();
  }

  private releaseMic() {
    this.stream?.getTracks().forEach((track) => track.stop());
    this.stream = null;
  }
}
