// Transcribes one tap-to-talk recording with gpt-transcribe. The browser
// POSTs the raw MediaRecorder blob with its real Content-Type. The transcript
// is only returned to the browser; it is never sent anywhere else from here
// and never logged. The OpenAI key stays on the server.
import OpenAI, { APIConnectionTimeoutError, APIUserAbortError, toFile } from "openai";

import {
  clientIp,
  hourlyBudget,
  isForeignOrigin,
  isVoiceEnabled,
  perMinuteLimit,
  readCappedBody,
  voiceError,
} from "@/lib/voice/guard";
import { GTA_KEYWORDS, TRANSCRIBE_CONTEXT } from "@/lib/voice/vocabulary";

export const maxDuration = 45;

// The app stops recording at 60 s. A full minute measured about 0.94 MB in
// Chrome (Opus, white noise: the encoder's worst case); 2 MB leaves room for
// Safari's AAC. Anything larger didn't come from the app's recorder.
const MAX_BYTES = 2 * 1024 * 1024;
const MIN_BYTES = 512; // a container header with no audio
const TIMEOUT_MS = 30_000;
const perIp = perMinuteLimit(10);
const appBudget = hourlyBudget(300);

// Container types gpt-transcribe accepts, keyed by the base MIME type a
// browser's MediaRecorder reports. The file extension must match the content.
const EXTENSIONS: Record<string, string> = {
  "audio/webm": "webm",
  "video/webm": "webm",
  "audio/mp4": "mp4",
  "video/mp4": "mp4",
  "audio/x-m4a": "m4a",
  "audio/m4a": "m4a",
  "audio/aac": "m4a",
  "audio/ogg": "ogg",
  "audio/mpeg": "mp3",
  "audio/wav": "wav",
  "audio/x-wav": "wav",
  "audio/flac": "flac",
};

type TranscribeResponse = { text: string };

export async function POST(request: Request) {
  if (!isVoiceEnabled()) return new Response(null, { status: 404 });
  if (isForeignOrigin(request)) return voiceError(403, "bad_origin", "Cross-site requests are not allowed.");

  const baseType = (request.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
  const extension = EXTENSIONS[baseType];
  if (!extension) return voiceError(415, "unsupported_format", "That recording format isn’t supported.");

  const wait = perIp.take(clientIp(request));
  if (wait !== null) return voiceError(429, "rate_limited", "You’re asking faster than Vicki can listen. Please wait a moment.", wait);

  const body = await readCappedBody(request, MAX_BYTES);
  if (body === "too_large") return voiceError(413, "too_large", "That recording is too large. Keep questions under a minute.");
  if (body.byteLength < MIN_BYTES) return voiceError(400, "empty", "The recording was empty. Tap the mic and try again.");

  const apiKey = process.env.OPENAI_API_KEY?.trim();
  if (!apiKey) return voiceError(503, "not_configured", "Voice questions aren’t set up yet.");
  if (!appBudget.take()) return voiceError(429, "rate_limited", "Vicki is getting a lot of voice questions right now. Please type your question or try again later.");

  const model = process.env.OPENAI_TRANSCRIBE_MODEL?.trim() || "gpt-transcribe";
  const started = Date.now();
  try {
    const client = new OpenAI({ apiKey, maxRetries: 0, timeout: TIMEOUT_MS });
    const file = await toFile(body, `question.${extension}`, { type: baseType });
    const result = await client.audio.transcriptions.create(
      {
        file,
        model,
        keywords: [...GTA_KEYWORDS],
        languages: ["en"],
        prompt: TRANSCRIBE_CONTEXT,
        response_format: "json",
      },
      { signal: request.signal },
    );
    const audioSeconds = result.usage?.type === "duration" ? result.usage.seconds : undefined;
    // Metadata only: never log the transcript.
    console.info(`[voice] transcribe ${JSON.stringify({ model, ms: Date.now() - started, bytes: body.byteLength, type: baseType, audioSeconds })}`);
    const reply: TranscribeResponse = { text: (result.text ?? "").trim() };
    return Response.json(reply, { headers: { "cache-control": "no-store" } });
  } catch (error) {
    if (error instanceof APIUserAbortError || request.signal.aborted) return new Response(null, { status: 499 });
    if (error instanceof APIConnectionTimeoutError) return voiceError(504, "timeout", "That took too long to hear. Please try again.");
    const status = error instanceof OpenAI.APIError ? error.status : undefined;
    const message = error instanceof Error ? error.message : String(error);
    console.warn(`[voice] transcribe failed ${JSON.stringify({ model, status, message: message.slice(0, 300) })}`);
    if (status === 400) return voiceError(400, "unreadable", "Vicki couldn’t make out that recording. Please try again.");
    if (status === 429) return voiceError(429, "rate_limited", "Voice questions are busy right now. Please try again shortly.");
    if (status === 401 || status === 403) return voiceError(503, "not_configured", "Voice questions aren’t available right now.");
    return voiceError(502, "upstream_error", "Something went wrong while listening. Please try again.");
  }
}
