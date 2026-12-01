// Browser voice modules, run in Node with small fakes for the browser APIs.
import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";

import { speechErrorKind, speechRequestBody } from "@/lib/voice/browser/player";
import { MAX_RECORDING_SECONDS, RECORDABLE_TYPES, RecorderError, TapRecorder, canRecord, supportedRecordingType } from "@/lib/voice/browser/recorder";

// --- the speech request ------------------------------------------------------

describe("speechRequestBody", () => {
  // An answer as /api/ask returns it, round-tripped through JSON like fetch does.
  const answer = JSON.parse(
    JSON.stringify("The closest Ammu-Nation is on Ocean Drive [1].\n\n1. Open the map\n2. Set a **waypoint** — ~$500 “café” 🚗"),
  ) as string;

  it("sends exactly the displayed answer and its token, nothing else", () => {
    const body = JSON.parse(speechRequestBody({ answer, token: "v1.abc.def" }));
    assert.deepEqual(Object.keys(body).sort(), ["answer", "token"]);
    assert.equal(body.answer, answer, "byte-for-byte the same string");
    assert.equal(body.token, "v1.abc.def");
  });

  it("ignores anything extra on the message", () => {
    const message = { answer, token: "t", text: "say this instead", sourceCount: 0 };
    assert.deepEqual(Object.keys(JSON.parse(speechRequestBody(message))).sort(), ["answer", "token"]);
  });
});

describe("speechErrorKind", () => {
  it("maps the speech route's responses to what the UI offers", () => {
    assert.equal(speechErrorKind(410, "token_expired"), "expired");
    assert.equal(speechErrorKind(429, "play_limit"), "limit");
    assert.equal(speechErrorKind(429, "rate_limited"), "busy");
    assert.equal(speechErrorKind(503, "not_configured"), "unavailable");
    assert.equal(speechErrorKind(404), "unavailable");
    assert.equal(speechErrorKind(403, "invalid_token"), "failed");
    assert.equal(speechErrorKind(502, "upstream_error"), "failed");
  });
});

// --- the recorder ------------------------------------------------------------

class FakeTrack {
  readyState = "live";
  stop() {
    this.readyState = "ended";
  }
}

class FakeMediaRecorder {
  static types = ["audio/webm;codecs=opus", "audio/webm"];
  static isTypeSupported(type: string) {
    return FakeMediaRecorder.types.includes(type);
  }
  state = "inactive";
  mimeType: string;
  ondataavailable: ((event: { data: Blob }) => void) | null = null;
  onstop: (() => void) | null = null;
  onerror: (() => void) | null = null;
  constructor(_stream: unknown, options?: { mimeType?: string }) {
    this.mimeType = options?.mimeType ?? "audio/webm";
  }
  start() {
    this.state = "recording";
  }
  stop() {
    this.state = "inactive";
    this.ondataavailable?.({ data: new Blob([new Uint8Array(2048)], { type: this.mimeType }) });
    setTimeout(() => this.onstop?.(), 0);
  }
}

const g = globalThis as Record<string, unknown>;
let tracks: FakeTrack[] = [];
let getUserMedia: () => Promise<unknown>;
const saved = { window: g.window, MediaRecorder: g.MediaRecorder };

beforeEach(() => {
  tracks = [];
  getUserMedia = async () => {
    const track = new FakeTrack();
    tracks.push(track);
    return { getTracks: () => [track], getAudioTracks: () => [track] };
  };
  g.window = { isSecureContext: true };
  g.MediaRecorder = FakeMediaRecorder;
  Object.defineProperty(globalThis.navigator, "mediaDevices", {
    configurable: true,
    value: { getUserMedia: () => getUserMedia() },
  });
});

afterEach(() => {
  g.window = saved.window;
  g.MediaRecorder = saved.MediaRecorder;
});

const live = () => tracks.filter((track) => track.readyState === "live").length;

describe("TapRecorder", () => {
  it("records until stop(), then releases the mic", async () => {
    const recorder = new TapRecorder();
    const { done } = await recorder.start();
    assert.equal(live(), 1);
    recorder.stop();
    const recording = await done;
    assert.ok(recording);
    assert.equal(recording.type, "audio/webm;codecs=opus");
    assert.equal(recording.autoStopped, false);
    assert.equal(recording.blob.size, 2048);
    assert.equal(live(), 0);
  });

  it("stops by itself at the time limit and says so", async () => {
    const recorder = new TapRecorder();
    const ticks: number[] = [];
    const { done } = await recorder.start({ maxSeconds: 0.6, onTick: (s) => ticks.push(s) });
    const recording = await done;
    assert.ok(recording);
    assert.equal(recording.autoStopped, true);
    assert.ok(recording.seconds >= 0.6 && recording.seconds < 1.5, String(recording.seconds));
    assert.ok(ticks.length >= 2 && ticks.every((s) => s <= 0.6));
    assert.equal(live(), 0);
  });

  it("defaults to a 60-second limit", () => {
    assert.equal(MAX_RECORDING_SECONDS, 60);
  });

  it("throws the recording away on cancel()", async () => {
    const recorder = new TapRecorder();
    const { done } = await recorder.start();
    recorder.cancel();
    assert.equal(await done, null);
    assert.equal(live(), 0);
  });

  it("releases the mic if cancelled while the permission prompt is open", async () => {
    let grant: () => void = () => {};
    getUserMedia = () =>
      new Promise((resolve) => {
        grant = () => {
          const track = new FakeTrack();
          tracks.push(track);
          resolve({ getTracks: () => [track], getAudioTracks: () => [track] });
        };
      });
    const recorder = new TapRecorder();
    const started = recorder.start();
    recorder.cancel();
    grant();
    const { done } = await started;
    assert.equal(await done, null);
    assert.equal(live(), 0);
  });

  it("explains a denied permission", async () => {
    getUserMedia = () => Promise.reject(new DOMException("no", "NotAllowedError"));
    await assert.rejects(new TapRecorder().start(), (error: RecorderError) => error.code === "denied" && /Microphone access is off/.test(error.message));
  });

  it("refuses insecure pages and browsers without MediaRecorder", async () => {
    g.window = { isSecureContext: false };
    await assert.rejects(new TapRecorder().start(), (error: RecorderError) => error.code === "insecure");
    g.window = { isSecureContext: true };
    delete g.MediaRecorder;
    await assert.rejects(new TapRecorder().start(), (error: RecorderError) => error.code === "unsupported");
  });

  it("rejects a finished recording that isn't WebM, and releases the mic", async () => {
    const recorder = new TapRecorder();
    const { done } = await recorder.start();
    (recorder as unknown as { recorder: FakeMediaRecorder }).recorder.mimeType = "audio/mp4";
    recorder.stop();
    await assert.rejects(done, (error: RecorderError) => error.code === "format");
    assert.equal(live(), 0);
  });

  it("records WebM/Opus only, preferring Opus", () => {
    assert.equal(supportedRecordingType(), "audio/webm;codecs=opus");
    FakeMediaRecorder.types = ["audio/webm"];
    try {
      assert.equal(supportedRecordingType(), "audio/webm");
    } finally {
      FakeMediaRecorder.types = ["audio/webm;codecs=opus", "audio/webm"];
    }
    assert.deepEqual(RECORDABLE_TYPES, ["audio/webm", "video/webm"]);
  });

  it("never falls back to MP4 or the browser default: no WebM means a clear error before the mic opens", async () => {
    FakeMediaRecorder.types = ["audio/mp4;codecs=mp4a.40.2", "audio/mp4", "audio/aac"];
    let asked = 0;
    getUserMedia = async () => {
      asked += 1;
      return { getTracks: () => [], getAudioTracks: () => [] };
    };
    try {
      assert.equal(supportedRecordingType(), "");
      await assert.rejects(
        new TapRecorder().start(),
        (error: RecorderError) => error.code === "format" && /can’t record in a format Vicki understands/.test(error.message),
      );
      assert.equal(asked, 0, "no permission prompt");
      assert.equal(live(), 0);
    } finally {
      FakeMediaRecorder.types = ["audio/webm;codecs=opus", "audio/webm"];
    }
  });

  it("asks MediaRecorder for the WebM type explicitly", async () => {
    const recorder = new TapRecorder();
    const { done } = await recorder.start();
    assert.equal((recorder as unknown as { recorder: FakeMediaRecorder }).recorder.mimeType, "audio/webm;codecs=opus");
    recorder.cancel();
    await done;
  });

  it("shows the mic wherever MediaRecorder exists, so a browser without WebM gets the error above", () => {
    assert.equal(canRecord(), true);
    FakeMediaRecorder.types = [];
    try {
      assert.equal(canRecord(), true);
    } finally {
      FakeMediaRecorder.types = ["audio/webm;codecs=opus", "audio/webm"];
    }
    delete g.MediaRecorder;
    assert.equal(canRecord(), false);
  });
});
