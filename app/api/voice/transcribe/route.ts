// Transcribes one tap-to-talk recording with gpt-transcribe. The browser
// converts its recording to 16 kHz mono 16-bit WAV and POSTs it as
// audio/wav. The transcript is only returned to the browser; it is never sent
// anywhere else from here and never logged. The OpenAI key stays on the server.
//
// Cost control: uncompressed PCM is exactly 32,000 bytes a second, so the
// recording's length comes from the byte count, not from anything the client
// says (see lib/voice/wav.ts). That length is charged to a per-client and an
// app-wide hourly audio budget before the audio is sent to OpenAI, and is
// never refunded once sent. Within one server instance, OpenAI can't receive
// more audio than the budgets allow, however many requests arrive at once.
// The budgets are in memory and per instance: the OpenAI project's spend
// limit is the cap across instances and restarts.
import OpenAI, { APIConnectionTimeoutError, APIUserAbortError, toFile } from "openai";

import {
  clientIp,
  hourlyBudget,
  isForeignOrigin,
  isVoiceEnabled,
  perKeyHourlyBudget,
  perMinuteLimit,
  readCappedBody,
  voiceError,
} from "@/lib/voice/guard";
import { GTA_KEYWORDS, TRANSCRIBE_CONTEXT } from "@/lib/voice/vocabulary";
import { MAX_WAV_BYTES, WAV_CONTENT_TYPE, checkWav } from "@/lib/voice/wav";

export const maxDuration = 45;

const TIMEOUT_MS = 30_000;
const perIp = perMinuteLimit(10);
const appRequests = hourlyBudget(300);
// Audio seconds an hour: about 40 typical questions per client, and about
// $0.27 an hour app-wide at gpt-transcribe's $0.0045 a minute.
const perIpAudio = perKeyHourlyBudget(600);
const appAudio = hourlyBudget(3600);

const TOO_LONG = "That recording is too long. Keep questions under a minute.";

type TranscribeResponse = { text: string };

export async function POST(request: Request) {
  if (!isVoiceEnabled()) return new Response(null, { status: 404 });
  if (isForeignOrigin(request)) return voiceError(403, "bad_origin", "Cross-site requests are not allowed.");

  const contentType = request.headers.get("content-type");
  if ((contentType ?? "").split(";")[0].trim().toLowerCase() !== WAV_CONTENT_TYPE) {
    return voiceError(415, "unsupported_format", "That recording format isn’t supported.");
  }

  const ip = clientIp(request);
  const wait = perIp.take(ip);
  if (wait !== null) return voiceError(429, "rate_limited", "You’re asking faster than Vicki can listen. Please wait a moment.", wait);

  const body = await readCappedBody(request, MAX_WAV_BYTES);
  if (body === "too_large") return voiceError(413, "too_long", TOO_LONG);
  const wav = checkWav(contentType, body);
  if (!wav.ok) {
    if (wav.reason === "too_long") return voiceError(413, "too_long", TOO_LONG);
    if (wav.reason === "empty") return voiceError(400, "empty", "The recording was empty. Tap the mic and try again.");
    return voiceError(415, "unsupported_format", "That recording format isn’t supported.");
  }

  const apiKey = process.env.OPENAI_API_KEY?.trim();
  if (!apiKey) return voiceError(503, "not_configured", "Voice questions aren’t set up yet.");

  // Charge everything before sending. If a later check refuses, give back
  // the earlier charges: nothing was sent for them.
  const seconds = wav.seconds;
  const quotaWait = perIpAudio.take(ip, seconds);
  if (quotaWait !== null) {
    return voiceError(429, "voice_quota", "You’ve used a lot of voice time this hour. Please type your question or try again later.", quotaWait);
  }
  if (!appAudio.take(seconds)) {
    perIpAudio.release(ip, seconds);
    return voiceError(429, "rate_limited", "Vicki is getting a lot of voice questions right now. Please type your question or try again later.");
  }
  if (!appRequests.take()) {
    appAudio.release(seconds);
    perIpAudio.release(ip, seconds);
    return voiceError(429, "rate_limited", "Vicki is getting a lot of voice questions right now. Please type your question or try again later.");
  }
  // From here on the charge stays, whatever happens: a timeout, a cancelled
  // request or a provider error may still be billed.

  const model = process.env.OPENAI_TRANSCRIBE_MODEL?.trim() || "gpt-transcribe";
  const started = Date.now();
  try {
    const client = new OpenAI({ apiKey, maxRetries: 0, timeout: TIMEOUT_MS });
    const file = await toFile(body, "question.wav", { type: WAV_CONTENT_TYPE });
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
    console.info(`[voice] transcribe ${JSON.stringify({ model, ms: Date.now() - started, bytes: body.byteLength, seconds, audioSeconds })}`);
    // OpenAI measuring more audio than the bytes allow would mean the cost
    // model above is wrong. Never expected; logged so it can't go unnoticed.
    if (audioSeconds !== undefined && audioSeconds > seconds + 2) {
      console.warn(`[voice] transcribe duration mismatch ${JSON.stringify({ model, seconds, audioSeconds })}`);
    }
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
