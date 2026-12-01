// Turns a MediaRecorder recording (WebM/Opus) into the 16 kHz mono 16-bit WAV
// that /api/voice/transcribe accepts. Uses the browser's own decoder through
// an OfflineAudioContext, which neither plays audio nor touches the iPhone
// audio session, so playback of Vicki's answer is unaffected. Runs after the
// recording has stopped and the mic is released.
import { MIN_WAV_BYTES, WAV_CONTENT_TYPE, WAV_SAMPLE_RATE, encodeWav } from "@/lib/voice/wav";

export type WavErrorCode = "unsupported" | "empty" | "decode";

const MESSAGES: Record<WavErrorCode, string> = {
  unsupported: "This browser can’t prepare recordings for Vicki. You can type your question instead.",
  empty: "The recording was empty. Tap the mic and try again.",
  decode: "Couldn’t process that recording. Please try again, or type your question.",
};

export class WavConversionError extends Error {
  code: WavErrorCode;
  constructor(code: WavErrorCode) {
    super(MESSAGES[code]);
    this.code = code;
  }
}

// Whether this browser can do the conversion. Only call in the browser.
export function canConvertToWav(): boolean {
  return typeof OfflineAudioContext !== "undefined";
}

// Decodes and resamples to 16 kHz. A 16 kHz OfflineAudioContext worked in
// every browser tested; the fallback (decode at 48 kHz, then render at 16 kHz)
// covers a browser that refuses that sample rate for decoding.
async function decodeAt16k(data: ArrayBuffer): Promise<AudioBuffer> {
  let context: OfflineAudioContext;
  try {
    context = new OfflineAudioContext(1, 1, WAV_SAMPLE_RATE);
  } catch {
    const decoded = await new OfflineAudioContext(1, 1, 48_000).decodeAudioData(data);
    const render = new OfflineAudioContext(1, Math.max(1, Math.ceil(decoded.duration * WAV_SAMPLE_RATE)), WAV_SAMPLE_RATE);
    const source = render.createBufferSource();
    source.buffer = decoded;
    source.connect(render.destination);
    source.start();
    return render.startRendering();
  }
  return context.decodeAudioData(data);
}

// The recording as a WAV upload. Throws WavConversionError with a message
// that can be shown as is. `seconds` is how long the recording ran; a very
// short tap that can't be decoded is reported as empty, not as a failure.
export async function recordingToWav(recording: { blob: Blob; seconds: number }): Promise<Blob> {
  if (!canConvertToWav()) throw new WavConversionError("unsupported");
  let audio: AudioBuffer;
  try {
    audio = await decodeAt16k(await recording.blob.arrayBuffer());
  } catch {
    throw new WavConversionError(recording.seconds < 1 ? "empty" : "decode");
  }
  if (audio.sampleRate !== WAV_SAMPLE_RATE) throw new WavConversionError("decode");
  const channels: Float32Array[] = [];
  for (let channel = 0; channel < audio.numberOfChannels; channel += 1) channels.push(audio.getChannelData(channel));
  const wav = encodeWav(channels);
  if (wav.byteLength < MIN_WAV_BYTES) throw new WavConversionError("empty");
  return new Blob([wav], { type: WAV_CONTENT_TYPE });
}
