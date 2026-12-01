// The one audio format /api/voice/transcribe accepts: 16 kHz, mono, 16-bit
// PCM in a WAV file with the canonical 44-byte header and nothing else.
// Uncompressed PCM is exactly 32,000 bytes a second, so the server can work
// out a recording's length (and its transcription cost) from the byte count
// alone, without trusting anything the client says about it. Used by both the
// browser (to encode) and the server (to check), so it has no browser or
// server-only APIs.

export const WAV_CONTENT_TYPE = "audio/wav";
export const WAV_SAMPLE_RATE = 16_000;
export const WAV_BYTES_PER_SECOND = WAV_SAMPLE_RATE * 2; // mono × 16-bit
export const WAV_HEADER_BYTES = 44;

// The browser stops recording at 60 s; 62 s allows for timer and encoder
// rounding. Anything shorter than 0.3 s has nothing to transcribe.
export const MAX_AUDIO_SECONDS = 62;
export const MIN_AUDIO_SECONDS = 0.3;
export const MAX_WAV_BYTES = WAV_HEADER_BYTES + MAX_AUDIO_SECONDS * WAV_BYTES_PER_SECOND; // 1,984,044
export const MIN_WAV_BYTES = WAV_HEADER_BYTES + Math.ceil(MIN_AUDIO_SECONDS * WAV_BYTES_PER_SECOND); // 9,644

// The canonical header for `dataBytes` bytes of 16 kHz mono 16-bit PCM.
export function wavHeader(dataBytes: number): Uint8Array<ArrayBuffer> {
  const header = new Uint8Array(WAV_HEADER_BYTES);
  const view = new DataView(header.buffer);
  const ascii = (offset: number, text: string) => {
    for (let i = 0; i < text.length; i += 1) header[offset + i] = text.charCodeAt(i);
  };
  ascii(0, "RIFF");
  view.setUint32(4, 36 + dataBytes, true);
  ascii(8, "WAVE");
  ascii(12, "fmt ");
  view.setUint32(16, 16, true); // fmt chunk size: plain PCM, no extension
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, WAV_SAMPLE_RATE, true);
  view.setUint32(28, WAV_BYTES_PER_SECOND, true); // byte rate
  view.setUint16(32, 2, true); // block align
  view.setUint16(34, 16, true); // bits per sample
  ascii(36, "data");
  view.setUint32(40, dataBytes, true);
  return header;
}

// Mixes channels (Float32 samples at 16 kHz) down to mono and encodes them as
// a WAV file, keeping at most `maxSeconds` of audio.
export function encodeWav(channels: Float32Array[], maxSeconds = MAX_AUDIO_SECONDS): Uint8Array<ArrayBuffer> {
  const available = channels.length ? Math.min(...channels.map((channel) => channel.length)) : 0;
  const frames = Math.min(available, Math.floor(maxSeconds * WAV_SAMPLE_RATE));
  const bytes = new Uint8Array(WAV_HEADER_BYTES + frames * 2);
  bytes.set(wavHeader(frames * 2));
  const view = new DataView(bytes.buffer);
  for (let i = 0; i < frames; i += 1) {
    let sum = 0;
    for (const channel of channels) sum += channel[i];
    const sample = Math.max(-1, Math.min(1, sum / channels.length));
    view.setInt16(WAV_HEADER_BYTES + i * 2, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true);
  }
  return bytes;
}

export type WavCheck =
  | { ok: true; dataBytes: number; seconds: number }
  | { ok: false; reason: "unsupported_format" | "too_long" | "empty" };

// The server's check. Nothing in the client's header is read for meaning: the
// header must be byte-for-byte the canonical one for this body's real length,
// so a wrong format, sample rate, channel count, bit depth or byte rate, an
// extra chunk, or a size field that doesn't match the bytes all fail. The
// duration (and so the cost) comes from the PCM byte count, rounded up to
// whole seconds the way OpenAI reports them.
export function checkWav(contentType: string | null, body: Uint8Array): WavCheck {
  const baseType = (contentType ?? "").split(";")[0].trim().toLowerCase();
  if (baseType !== WAV_CONTENT_TYPE) return { ok: false, reason: "unsupported_format" };
  if (body.byteLength > MAX_WAV_BYTES) return { ok: false, reason: "too_long" };
  if (body.byteLength < MIN_WAV_BYTES) return { ok: false, reason: "empty" };
  const dataBytes = body.byteLength - WAV_HEADER_BYTES;
  if (dataBytes % 2 !== 0) return { ok: false, reason: "unsupported_format" };
  const expected = wavHeader(dataBytes);
  for (let i = 0; i < WAV_HEADER_BYTES; i += 1) {
    if (body[i] !== expected[i]) return { ok: false, reason: "unsupported_format" };
  }
  return { ok: true, dataBytes, seconds: Math.ceil(dataBytes / WAV_BYTES_PER_SECOND) };
}
