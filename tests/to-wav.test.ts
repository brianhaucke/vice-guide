// Browser-side conversion of a recording to WAV, with OfflineAudioContext
// replaced by a fake (Node has no Web Audio). Real decoding was checked in
// Chrome, Safari and iPhone Safari; these tests cover the code paths.
import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";

import { WavConversionError, canConvertToWav, recordingToWav } from "@/lib/voice/browser/to-wav";
import { checkWav } from "@/lib/voice/wav";

type Decoded = { sampleRate: number; numberOfChannels: number; duration: number; length: number; getChannelData(i: number): Float32Array };

function decoded(seconds: number, channels = 2, sampleRate = 16_000): Decoded {
  const data = Array.from({ length: channels }, () => new Float32Array(Math.round(seconds * sampleRate)).fill(0.25));
  return { sampleRate, numberOfChannels: channels, duration: seconds, length: data[0].length, getChannelData: (i) => data[i] };
}

const g = globalThis as Record<string, unknown>;
const saved = g.OfflineAudioContext;
let behaviour: {
  rejectRates: number[];
  decode: (rate: number) => Promise<Decoded>;
  render?: () => Promise<Decoded>;
  created: number[];
};

class FakeOfflineAudioContext {
  sampleRate: number;
  destination = {};
  constructor(_channels: number, _length: number, sampleRate: number) {
    if (behaviour.rejectRates.includes(sampleRate)) throw new DOMException("rate", "NotSupportedError");
    behaviour.created.push(sampleRate);
    this.sampleRate = sampleRate;
  }
  decodeAudioData() {
    return behaviour.decode(this.sampleRate);
  }
  createBufferSource() {
    return { buffer: null, connect() {}, start() {} };
  }
  startRendering() {
    return behaviour.render ? behaviour.render() : Promise.resolve(decoded(1, 1, this.sampleRate));
  }
}

beforeEach(() => {
  behaviour = { rejectRates: [], decode: async (rate) => decoded(5, 2, rate), created: [] };
  g.OfflineAudioContext = FakeOfflineAudioContext;
});
afterEach(() => {
  g.OfflineAudioContext = saved;
});

const recording = (seconds = 5) => ({ blob: new Blob([new Uint8Array(4096)], { type: "audio/webm;codecs=opus" }), seconds });

async function rejectsWith(promise: Promise<unknown>, code: string) {
  await assert.rejects(promise, (error: unknown) => error instanceof WavConversionError && error.code === code);
}

describe("recordingToWav", () => {
  it("decodes at 16 kHz, mixes to mono and returns a WAV the server accepts", async () => {
    const wav = await recordingToWav(recording());
    assert.equal(wav.type, "audio/wav");
    const bytes = new Uint8Array(await wav.arrayBuffer());
    assert.deepEqual(checkWav(wav.type, bytes), { ok: true, dataBytes: 160_000, seconds: 5 });
    assert.deepEqual(behaviour.created, [16_000]);
    assert.equal(new DataView(bytes.buffer).getInt16(44, true), 8191, "0.25 on both channels → 0.25 mono");
  });

  it("keeps at most 62 seconds of a longer recording", async () => {
    behaviour.decode = async (rate) => decoded(65, 1, rate);
    const wav = await recordingToWav(recording(65));
    assert.equal((checkWav(wav.type, new Uint8Array(await wav.arrayBuffer())) as { seconds: number }).seconds, 62);
  });

  it("falls back to decoding at 48 kHz and rendering at 16 kHz", async () => {
    behaviour.rejectRates = [];
    let first = true;
    // Refuse the first 16 kHz context (the decoding one), allow the render one.
    g.OfflineAudioContext = class extends FakeOfflineAudioContext {
      constructor(c: number, l: number, rate: number) {
        if (rate === 16_000 && first) {
          first = false;
          throw new DOMException("rate", "NotSupportedError");
        }
        super(c, l, rate);
      }
    };
    behaviour.decode = async () => decoded(5, 2, 48_000);
    behaviour.render = async () => decoded(5, 1, 16_000);
    const wav = await recordingToWav(recording());
    assert.deepEqual(behaviour.created, [48_000, 16_000]);
    assert.equal((checkWav(wav.type, new Uint8Array(await wav.arrayBuffer())) as { seconds: number }).seconds, 5);
  });

  it("fails safely when this browser has no OfflineAudioContext", async () => {
    delete g.OfflineAudioContext;
    assert.equal(canConvertToWav(), false);
    await rejectsWith(recordingToWav(recording()), "unsupported");
  });

  it("fails safely when the browser can't decode the recording", async () => {
    behaviour.decode = () => Promise.reject(new DOMException("Decoding failed", "EncodingError"));
    await rejectsWith(recordingToWav(recording(5)), "decode");
    // A tap too short to decode is reported as an empty recording.
    await rejectsWith(recordingToWav(recording(0.4)), "empty");
  });

  it("refuses audio shorter than the server's minimum", async () => {
    behaviour.decode = async (rate) => decoded(0.2, 1, rate);
    await rejectsWith(recordingToWav(recording(0.2)), "empty");
  });

  it("refuses decoded audio at an unexpected sample rate", async () => {
    behaviour.decode = async () => decoded(5, 1, 48_000);
    await rejectsWith(recordingToWav(recording()), "decode");
  });

  it("gives messages that can be shown as is", () => {
    assert.match(new WavConversionError("unsupported").message, /type your question/);
    assert.match(new WavConversionError("empty").message, /empty/);
    assert.match(new WavConversionError("decode").message, /Couldn’t process that recording/);
  });
});
