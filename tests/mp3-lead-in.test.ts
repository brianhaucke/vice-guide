// Copied from app/spike/voice-poc/test/mp3-lead-in.test.ts for the production
// module, plus tests for silentMp3() and withLeadIn().
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { Mp3LeadIn, id3TagLength, parseFrameHeader, silentFrames, silentMp3, withLeadIn } from "@/lib/voice/browser/mp3-lead-in";

// The exact shape ElevenLabs returns for mp3_44100_128: a 44-byte ID3v2.4 tag,
// then MPEG-1 Layer III, 128 kbps, 44.1 kHz, mono frames (header FF FB 90 C4).
const HEADER = [0xff, 0xfb, 0x90, 0xc4];
const FRAME_BYTES = 417;

function id3Tag(bodyBytes: number, footer = false): Uint8Array {
  const tag = new Uint8Array(10 + bodyBytes + (footer ? 10 : 0));
  tag.set([0x49, 0x44, 0x33, 4, 0, footer ? 0x10 : 0, 0, 0, (bodyBytes >> 7) & 0x7f, bodyBytes & 0x7f]);
  tag.fill(0x54, 10, 10 + bodyBytes); // tag body ("TSSE..." in the real stream)
  return tag;
}

function audioFrames(count: number): Uint8Array {
  const frames = new Uint8Array(count * (FRAME_BYTES + 1));
  for (let i = 0; i < count; i += 1) {
    const at = i * (FRAME_BYTES + 1);
    frames.set([0xff, 0xfb, 0x92, 0xc4], at); // padded frame
    frames.fill(0x5a + i, at + 4, at + FRAME_BYTES + 1);
  }
  return frames;
}

const join = (...parts: Uint8Array[]) => {
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
};

function runLeadIn(stream: Uint8Array, chunkSizes: number[], ms = 300) {
  const leadIn = new Mp3LeadIn(ms);
  const out: Uint8Array[] = [];
  let at = 0;
  let i = 0;
  while (at < stream.length) {
    const size = chunkSizes[i++ % chunkSizes.length];
    out.push(leadIn.push(stream.slice(at, at + size)));
    at += size;
  }
  out.push(leadIn.flush());
  return { bytes: join(...out), silenceBytes: leadIn.silenceBytes };
}

describe("id3TagLength", () => {
  it("measures a tag, including the optional footer", () => {
    assert.equal(id3TagLength(id3Tag(34)), 44);
    assert.equal(id3TagLength(id3Tag(300)), 310, "size uses 7-bit syncsafe bytes");
    assert.equal(id3TagLength(id3Tag(34, true)), 54);
  });
  it("returns 0 for audio, and null when it can't tell yet", () => {
    assert.equal(id3TagLength(Uint8Array.from(HEADER)), 0);
    assert.equal(id3TagLength(Uint8Array.from([0x49, 0x44])), null);
    assert.equal(id3TagLength(Uint8Array.from([0x49, 0x44, 0x33, 4])), null);
  });
});

describe("silent frames", () => {
  it("parses ElevenLabs' frame header", () => {
    assert.deepEqual(parseFrameHeader(Uint8Array.from(HEADER)), { frameBytes: 417, sideInfoBytes: 17, samples: 1152, sampleRate: 44100 });
    assert.equal(parseFrameHeader(Uint8Array.from([0x49, 0x44, 0x33, 4])), null);
  });
  it("builds ~300 ms of zeroed frames with the stream's own header", () => {
    const silence = silentFrames(Uint8Array.from([0xff, 0xfb, 0x92, 0xc4]), 300)!;
    const count = silence.length / FRAME_BYTES;
    assert.equal(count, 12, "12 × 26.1 ms = 313 ms");
    for (let i = 0; i < count; i += 1) {
      const frame = silence.subarray(i * FRAME_BYTES, (i + 1) * FRAME_BYTES);
      assert.deepEqual([...frame.subarray(0, 4)], HEADER, "padding bit cleared");
      assert.ok(frame.subarray(4).every((byte) => byte === 0));
    }
  });
});

describe("Mp3LeadIn", () => {
  const frames = audioFrames(5);
  const stream = join(id3Tag(34), frames);

  it("drops the ID3 tag and puts silence in front of the first frame", () => {
    const { bytes, silenceBytes } = runLeadIn(stream, [stream.length]);
    assert.equal(silenceBytes, 12 * FRAME_BYTES);
    assert.deepEqual([...bytes.subarray(0, 4)], HEADER);
    assert.deepEqual(bytes.subarray(silenceBytes), frames, "the speech frames are untouched");
  });

  it("gives the same output however the network splits the stream", () => {
    const whole = runLeadIn(stream, [stream.length]).bytes;
    for (const sizes of [[1], [3], [7, 50], [43, 1, 2], [44], [46, 1000]]) {
      assert.deepEqual(runLeadIn(stream, sizes).bytes, whole, `chunks of ${sizes.join(",")}`);
    }
  });

  it("handles a stream with no ID3 tag", () => {
    const { bytes, silenceBytes } = runLeadIn(frames, [100]);
    assert.equal(silenceBytes, 12 * FRAME_BYTES);
    assert.deepEqual(bytes.subarray(silenceBytes), frames);
  });

  it("passes anything that isn't Layer III MP3 through unchanged, with no silence", () => {
    const other = new TextEncoder().encode("not an mp3 stream at all");
    const { bytes, silenceBytes } = runLeadIn(other, [5]);
    assert.equal(silenceBytes, 0);
    assert.deepEqual(bytes, other);
  });

  it("returns held-back bytes at the end of a very short stream", () => {
    const leadIn = new Mp3LeadIn(300);
    assert.equal(leadIn.push(Uint8Array.from([0xff, 0xfb])).length, 0);
    assert.deepEqual([...leadIn.flush()], [0xff, 0xfb]);
  });

  it("passes later chunks straight through once started", () => {
    const leadIn = new Mp3LeadIn(300);
    leadIn.push(frames.slice(0, 10));
    const later = frames.slice(10, 20);
    assert.equal(leadIn.push(later), later);
  });
});

describe("silentMp3", () => {
  it("is whole ElevenLabs-shaped frames of silence", () => {
    const clip = silentMp3(300);
    assert.equal(clip.length, 12 * FRAME_BYTES);
    for (let at = 0; at < clip.length; at += FRAME_BYTES) {
      assert.deepEqual([...clip.subarray(at, at + 4)], HEADER);
      assert.ok(clip.subarray(at + 4, at + FRAME_BYTES).every((byte) => byte === 0));
    }
  });
});

describe("withLeadIn (whole-file path for older iPhones)", () => {
  it("matches the streaming lead-in byte for byte", () => {
    const stream = join(id3Tag(34), audioFrames(5));
    assert.deepEqual(withLeadIn(stream.slice(), 300), runLeadIn(stream, [7, 50]).bytes);
  });
  it("leaves non-MP3 bytes alone", () => {
    const other = new TextEncoder().encode("not an mp3");
    assert.deepEqual(withLeadIn(other, 300), other);
  });
});
