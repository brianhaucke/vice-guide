// The WAV format the transcription route accepts: encoding (browser side) and
// the server's check. Pure functions; no browser or network.
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  MAX_AUDIO_SECONDS,
  MAX_WAV_BYTES,
  MIN_WAV_BYTES,
  WAV_BYTES_PER_SECOND,
  WAV_HEADER_BYTES,
  checkWav,
  encodeWav,
  wavHeader,
} from "@/lib/voice/wav";

// A canonical WAV of `seconds` of (silent) audio, optionally tampered with.
function wav(seconds: number, tamper?: (bytes: Uint8Array, view: DataView) => void) {
  const dataBytes = Math.round((seconds * WAV_BYTES_PER_SECOND) / 2) * 2;
  const bytes = new Uint8Array(WAV_HEADER_BYTES + dataBytes);
  bytes.set(wavHeader(dataBytes));
  tamper?.(bytes, new DataView(bytes.buffer));
  return bytes;
}

const ascii = (bytes: Uint8Array, from: number) => String.fromCharCode(...bytes.slice(from, from + 4));

describe("wavHeader", () => {
  it("is the canonical 44-byte header for 16 kHz mono 16-bit PCM", () => {
    const header = wavHeader(32_000);
    const view = new DataView(header.buffer);
    assert.equal(header.length, 44);
    assert.equal(ascii(header, 0), "RIFF");
    assert.equal(view.getUint32(4, true), 36 + 32_000);
    assert.equal(ascii(header, 8), "WAVE");
    assert.equal(ascii(header, 12), "fmt ");
    assert.equal(view.getUint32(16, true), 16);
    assert.equal(view.getUint16(20, true), 1, "PCM");
    assert.equal(view.getUint16(22, true), 1, "mono");
    assert.equal(view.getUint32(24, true), 16_000, "sample rate");
    assert.equal(view.getUint32(28, true), 32_000, "byte rate");
    assert.equal(view.getUint16(32, true), 2, "block align");
    assert.equal(view.getUint16(34, true), 16, "bits");
    assert.equal(ascii(header, 36), "data");
    assert.equal(view.getUint32(40, true), 32_000);
  });

  it("sets the limits the plan specifies", () => {
    assert.equal(MAX_AUDIO_SECONDS, 62);
    assert.equal(MAX_WAV_BYTES, 1_984_044);
    assert.equal(MIN_WAV_BYTES, 9_644);
  });
});

describe("encodeWav", () => {
  it("mixes channels to mono and converts to 16-bit with clamping", () => {
    const left = new Float32Array([1, -1, 0.5, 2, -3]);
    const right = new Float32Array([1, -1, -0.5, 2, -3]);
    const bytes = encodeWav([left, right]);
    const view = new DataView(bytes.buffer);
    assert.equal(bytes.length, 44 + 5 * 2);
    const samples = [0, 1, 2, 3, 4].map((i) => view.getInt16(44 + i * 2, true));
    assert.deepEqual(samples, [32767, -32768, 0, 32767, -32768]);
    assert.equal(checkWav("audio/wav", bytes).ok, false, "5 samples is below the minimum");
  });

  it("produces exactly what the server accepts", () => {
    const tone = new Float32Array(16_000 * 5).map((_, i) => Math.sin((2 * Math.PI * 440 * i) / 16_000) * 0.5);
    const result = checkWav("audio/wav", encodeWav([tone]));
    assert.deepEqual(result, { ok: true, dataBytes: 160_000, seconds: 5 });
  });

  it("keeps at most 62 seconds", () => {
    const long = new Float32Array(16_000 * 70);
    const bytes = encodeWav([long]);
    assert.equal(bytes.length, MAX_WAV_BYTES);
    assert.equal(checkWav("audio/wav", bytes).ok, true);
  });

  it("handles no channels without throwing", () => {
    assert.equal(encodeWav([]).length, 44);
  });
});

describe("checkWav: duration from the real data length", () => {
  it("charges whole seconds, rounded up", () => {
    assert.deepEqual(checkWav("audio/wav", wav(10)), { ok: true, dataBytes: 320_000, seconds: 10 });
    assert.equal((checkWav("audio/wav", wav(10.01)) as { seconds: number }).seconds, 11);
    assert.equal((checkWav("audio/wav", wav(0.3)) as { seconds: number }).seconds, 1);
    assert.equal((checkWav("audio/wav", wav(62)) as { seconds: number }).seconds, 62);
  });

  it("refuses more than 62 seconds and less than 0.3 seconds", () => {
    assert.equal(checkWav("audio/wav", wav(62 + 2 / WAV_BYTES_PER_SECOND)).ok, false);
    assert.deepEqual(checkWav("audio/wav", wav(62 + 2 / WAV_BYTES_PER_SECOND)), { ok: false, reason: "too_long" });
    assert.deepEqual(checkWav("audio/wav", wav(0.29)), { ok: false, reason: "empty" });
    assert.deepEqual(checkWav("audio/wav", new Uint8Array(0)), { ok: false, reason: "empty" });
  });

  it("ignores size fields that lie: they must equal the real length", () => {
    const lies: [string, (b: Uint8Array, v: DataView) => void][] = [
      ["data size claims 10 minutes", (_, v) => v.setUint32(40, 600 * 32_000, true)],
      ["data size claims 100 bytes", (_, v) => v.setUint32(40, 100, true)],
      ["RIFF size claims 4 GB", (_, v) => v.setUint32(4, 0xffffffff, true)],
    ];
    for (const [name, tamper] of lies) assert.deepEqual(checkWav("audio/wav", wav(5, tamper)), { ok: false, reason: "unsupported_format" }, name);
  });
});

describe("checkWav: format", () => {
  it("accepts audio/wav only", () => {
    assert.equal(checkWav("audio/wav", wav(5)).ok, true);
    assert.equal(checkWav("audio/wav; codecs=1", wav(5)).ok, true);
    assert.equal(checkWav("AUDIO/WAV", wav(5)).ok, true);
    for (const type of ["audio/webm", "audio/webm;codecs=opus", "audio/mp4", "audio/mpeg", "audio/x-wav", "audio/wave", "application/octet-stream", "", null]) {
      assert.deepEqual(checkWav(type, wav(5)), { ok: false, reason: "unsupported_format" }, String(type));
    }
  });

  const wrong: [string, (b: Uint8Array, v: DataView) => void][] = [
    ["8 kHz", (_, v) => (v.setUint32(24, 8_000, true), v.setUint32(28, 16_000, true))],
    ["44.1 kHz", (_, v) => (v.setUint32(24, 44_100, true), v.setUint32(28, 88_200, true))],
    ["48 kHz", (_, v) => (v.setUint32(24, 48_000, true), v.setUint32(28, 96_000, true))],
    ["sample rate changed, byte rate kept", (_, v) => v.setUint32(24, 8_000, true)],
    ["byte rate changed, sample rate kept", (_, v) => v.setUint32(28, 8_000, true)],
    ["stereo", (_, v) => (v.setUint16(22, 2, true), v.setUint16(32, 4, true), v.setUint32(28, 64_000, true))],
    ["stereo, nothing else changed", (_, v) => v.setUint16(22, 2, true)],
    ["8-bit", (_, v) => (v.setUint16(34, 8, true), v.setUint16(32, 1, true), v.setUint32(28, 16_000, true))],
    ["24-bit", (_, v) => v.setUint16(34, 24, true)],
    ["block align 4", (_, v) => v.setUint16(32, 4, true)],
    ["32-bit float (format 3)", (_, v) => (v.setUint16(20, 3, true), v.setUint16(34, 32, true))],
    ["mu-law (format 7)", (_, v) => v.setUint16(20, 7, true)],
    ["WAVE_FORMAT_EXTENSIBLE", (_, v) => v.setUint16(20, 0xfffe, true)],
    ["fmt chunk size 18", (_, v) => v.setUint32(16, 18, true)],
    ["RIFX (big-endian)", (b) => (b[3] = 0x58)],
    ["not WAVE", (b) => b.set([0x41, 0x56, 0x49, 0x20], 8)],
    ["LIST chunk where data should be", (b) => b.set([0x4c, 0x49, 0x53, 0x54], 36)],
    ["WebM magic bytes", (b) => b.set([0x1a, 0x45, 0xdf, 0xa3], 0)],
  ];
  for (const [name, tamper] of wrong) {
    it(`refuses: ${name}`, () => assert.deepEqual(checkWav("audio/wav", wav(5, tamper)), { ok: false, reason: "unsupported_format" }));
  }

  it("refuses an odd data length", () => {
    const bytes = new Uint8Array(44 + 32_001);
    bytes.set(wavHeader(32_001));
    assert.deepEqual(checkWav("audio/wav", bytes), { ok: false, reason: "unsupported_format" });
  });

  it("refuses compressed audio labelled audio/wav", () => {
    const webm = new Uint8Array(20_000);
    webm.set([0x1a, 0x45, 0xdf, 0xa3]);
    const mp4 = new Uint8Array(20_000);
    mp4.set([0, 0, 0, 0x20, 0x66, 0x74, 0x79, 0x70], 0); // ....ftyp
    assert.equal(checkWav("audio/wav", webm).ok, false);
    assert.equal(checkWav("audio/wav", mp4).ok, false);
  });

  it("charges a valid header followed by anything by its byte length", () => {
    // Whatever follows the header is decoded as raw PCM of exactly this length,
    // so its cost is fixed by the bytes, not by what they contain.
    const bytes = wav(3);
    bytes.set([0x1a, 0x45, 0xdf, 0xa3, 0x66, 0x74, 0x79, 0x70], 44);
    assert.deepEqual(checkWav("audio/wav", bytes), { ok: true, dataBytes: 96_000, seconds: 3 });
  });
});
