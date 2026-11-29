// Prepends silence to a streamed MP3 so iPhone Safari doesn't swallow the
// first words while its audio output starts up. Copied from the voice POC
// (app/spike/voice-poc/mp3-lead-in.ts), plus silentMp3() and withLeadIn().
//
// ElevenLabs streams start with an ID3v2 tag and then MP3 frames with almost
// no leading silence (~80 ms). This strips the tag (it would otherwise sit
// mid-stream after the silence) and inserts silent frames that copy the
// stream's own frame header, so the silence has the same format as the speech.

const ID3_HEADER_BYTES = 10;
const MPEG1_L3_KBPS = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320];
const MPEG2_L3_KBPS = [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160];
const SAMPLE_RATES: Record<number, number[]> = { 3: [44100, 48000, 32000], 2: [22050, 24000, 16000], 0: [11025, 12000, 8000] };

// Length of a leading ID3v2 tag (header + body + optional footer), 0 if the
// bytes don't start with one, or null if more bytes are needed to tell.
export function id3TagLength(bytes: Uint8Array): number | null {
  const prefix = [0x49, 0x44, 0x33]; // "ID3"
  for (let i = 0; i < Math.min(bytes.length, prefix.length); i += 1) if (bytes[i] !== prefix[i]) return 0;
  if (bytes.length < ID3_HEADER_BYTES) return null;
  const size = ((bytes[6] & 0x7f) << 21) | ((bytes[7] & 0x7f) << 14) | ((bytes[8] & 0x7f) << 7) | (bytes[9] & 0x7f);
  const footer = bytes[5] & 0x10 ? ID3_HEADER_BYTES : 0;
  return ID3_HEADER_BYTES + size + footer;
}

export type FrameInfo = { frameBytes: number; sideInfoBytes: number; samples: number; sampleRate: number };

// Parses a Layer III frame header (the only layer ElevenLabs produces).
export function parseFrameHeader(bytes: Uint8Array): FrameInfo | null {
  if (bytes.length < 4 || bytes[0] !== 0xff || (bytes[1] & 0xe0) !== 0xe0) return null;
  const version = (bytes[1] >> 3) & 0x03; // 3 = MPEG-1, 2 = MPEG-2, 0 = MPEG-2.5
  const layer = (bytes[1] >> 1) & 0x03; // 1 = Layer III
  const bitrateIndex = bytes[2] >> 4;
  const rateIndex = (bytes[2] >> 2) & 0x03;
  if (version === 1 || layer !== 1 || bitrateIndex === 0 || bitrateIndex === 15 || rateIndex === 3) return null;
  const mpeg1 = version === 3;
  const kbps = (mpeg1 ? MPEG1_L3_KBPS : MPEG2_L3_KBPS)[bitrateIndex];
  const sampleRate = SAMPLE_RATES[version][rateIndex];
  const samples = mpeg1 ? 1152 : 576;
  const mono = bytes[3] >> 6 === 3;
  const sideInfoBytes = mpeg1 ? (mono ? 17 : 32) : mono ? 9 : 17;
  const frameBytes = Math.floor(((samples / 8) * kbps * 1000) / sampleRate); // without padding
  return { frameBytes, sideInfoBytes, samples, sampleRate };
}

// Silent frames shaped like `header`: same header (padding and CRC flags
// cleared), all-zero side info and main data, which decodes to silence.
export function silentFrames(header: Uint8Array, ms: number): Bytes | null {
  const info = parseFrameHeader(header);
  if (!info) return null;
  const count = Math.ceil((ms / 1000) * (info.sampleRate / info.samples));
  const frame = new Uint8Array(info.frameBytes);
  frame.set([header[0], header[1] | 0x01, header[2] & 0xfd, header[3]]); // no CRC, no padding
  const out = new Uint8Array(frame.length * count);
  for (let i = 0; i < count; i += 1) out.set(frame, i * frame.length);
  return out;
}

type Bytes = Uint8Array<ArrayBuffer>;

const concat = (a: Uint8Array, b: Uint8Array): Bytes => {
  const out = new Uint8Array(a.length + b.length);
  out.set(a);
  out.set(b, a.length);
  return out;
};

// Streaming transform: push() each network chunk and append what it returns.
// The first output is the silence followed by the first MP3 frame bytes; any
// ID3 tag is dropped, even if it spans several chunks. If the stream doesn't
// look like Layer III MP3, it passes through untouched with no silence.
export class Mp3LeadIn {
  private pending: Bytes = new Uint8Array(0);
  private skip = 0;
  private started = false;
  private ms: number;
  silenceBytes = 0;

  constructor(ms: number) {
    this.ms = ms;
  }

  push(chunk: Bytes): Bytes {
    if (this.started) return chunk;
    let bytes = concat(this.pending, chunk);
    for (;;) {
      if (this.skip > 0) {
        const dropped = Math.min(this.skip, bytes.length);
        this.skip -= dropped;
        bytes = bytes.subarray(dropped);
        if (this.skip > 0) return this.hold(bytes);
      }
      const tag = id3TagLength(bytes);
      if (tag === null) return this.hold(bytes);
      if (tag === 0) break;
      this.skip = tag;
    }
    if (bytes.length < 4) return this.hold(bytes);
    this.started = true;
    this.pending = new Uint8Array(0);
    const silence = silentFrames(bytes.subarray(0, 4), this.ms);
    this.silenceBytes = silence?.length ?? 0;
    return silence ? concat(silence, bytes) : bytes;
  }

  // End of stream: whatever was held back (a stream too short to inspect).
  flush(): Bytes {
    const rest = this.pending;
    this.pending = new Uint8Array(0);
    this.started = true;
    return rest;
  }

  private hold(bytes: Bytes): Bytes {
    this.pending = bytes.slice();
    return new Uint8Array(0);
  }
}

// The frame header ElevenLabs uses for mp3_44100_128: MPEG-1 Layer III,
// 128 kbps, 44.1 kHz, mono.
const ELEVENLABS_HEADER = Uint8Array.from([0xff, 0xfb, 0x90, 0xc4]);

// A standalone clip of silence, used to unlock an <audio> element inside a tap.
export function silentMp3(ms: number): Bytes {
  return silentFrames(ELEVENLABS_HEADER, ms)!;
}

// The whole-file version of Mp3LeadIn, for browsers that download the MP3
// before playing it (iPhones before iOS 17.1).
export function withLeadIn(mp3: Bytes, ms: number): Bytes {
  const leadIn = new Mp3LeadIn(ms);
  const head = leadIn.push(mp3);
  return concat(head, leadIn.flush());
}
