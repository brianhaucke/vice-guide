// Speaks a counselor answer with ElevenLabs, streamed as MP3.
//
// Only answers issued by /api/ask can be spoken. The browser sends back the
// answer exactly as /api/ask returned it plus the signed `speech.token` from
// that response; the token binds a hash of the answer, its source count and an
// expiry. The spoken text is derived here, on the server, from the verified
// answer (toSpeechText), so the browser can't choose what Vicki says. Answers
// longer than SPEECH_MAX_CHARS are cut at a sentence boundary and the response
// headers say so; nothing is added to the speech. The ElevenLabs key stays here.
import { toSpeechText } from "@/lib/counselor/speech-text";
import { verifySpeechToken, type SpeechTokenFailure } from "@/lib/counselor/speech-token";
import {
  clientIp,
  hourlyBudget,
  isForeignOrigin,
  isVoiceEnabled,
  perMinuteLimit,
  perTokenLimit,
  readCappedBody,
  voiceError,
} from "@/lib/voice/guard";

export const maxDuration = 60;

const MAX_BODY_BYTES = 64 * 1024; // an answer of a few thousand characters plus the token
const FIRST_BYTE_TIMEOUT_MS = 15_000;
const perIp = perMinuteLimit(10);
// "Try again" and "Tap to hear" can replay an answer; three plays is plenty.
const MAX_PLAYS_PER_TOKEN = 3;
const playsPerToken = perTokenLimit(MAX_PLAYS_PER_TOKEN);
const appRequests = hourlyBudget(200);
const appCharacters = hourlyBudget(100_000); // about $4/hour at Flash API rates
const VOICE_ID = /^[A-Za-z0-9]{8,64}$/;

const TOKEN_FAILURES: Record<Exclude<SpeechTokenFailure, "not_configured">, { status: number; message: string }> = {
  malformed: { status: 400, message: "That answer can’t be read aloud." },
  bad_signature: { status: 403, message: "That answer can’t be read aloud." },
  answer_mismatch: { status: 403, message: "That answer can’t be read aloud." },
  expired: { status: 410, message: "That answer is too old to read aloud. Ask again to hear it." },
};

function elevenLabsConfig() {
  const apiKey = process.env.ELEVENLABS_API_KEY?.trim();
  const voiceId = process.env.ELEVENLABS_VOICE_ID?.trim();
  const modelId = process.env.ELEVENLABS_MODEL_ID?.trim() || "eleven_flash_v2_5";
  return apiKey && voiceId && VOICE_ID.test(voiceId) ? { apiKey, voiceId, modelId } : null;
}

export async function POST(request: Request) {
  if (!isVoiceEnabled()) return new Response(null, { status: 404 });
  if (isForeignOrigin(request)) return voiceError(403, "bad_origin", "Cross-site requests are not allowed.");

  const wait = perIp.take(clientIp(request));
  if (wait !== null) return voiceError(429, "rate_limited", "Vicki needs a moment before reading another answer.", wait);

  const raw = await readCappedBody(request, MAX_BODY_BYTES);
  if (raw === "too_large") return voiceError(413, "too_large", "That answer is too long to read aloud.");
  let parsed: unknown;
  try {
    parsed = JSON.parse(new TextDecoder().decode(raw));
  } catch {
    return voiceError(400, "bad_json", "Expected a JSON body.");
  }
  // Only `answer` and `token` are read. Anything else the client sends (a
  // source count, text to speak, voice settings) is ignored.
  const { answer, token } = (typeof parsed === "object" && parsed !== null ? parsed : {}) as Record<string, unknown>;
  if (typeof answer !== "string" || !answer.trim()) return voiceError(400, "bad_request", "Expected the answer and its speech token.");

  const check = verifySpeechToken(token, answer);
  if (!check.ok) {
    if (check.reason === "not_configured") return voiceError(503, "not_configured", "Vicki’s voice isn’t set up yet.");
    const failure = TOKEN_FAILURES[check.reason];
    console.warn(`[voice] speak rejected ${JSON.stringify({ reason: check.reason })}`);
    return voiceError(failure.status, check.reason === "expired" ? "token_expired" : "invalid_token", failure.message);
  }

  const speech = toSpeechText(answer, check.sourceCount);
  if (!speech.text) return voiceError(422, "nothing_to_say", "That answer has nothing to read aloud.");

  const config = elevenLabsConfig();
  if (!config) return voiceError(503, "not_configured", "Vicki’s voice isn’t set up yet.");
  // `token` is a verified string here.
  if (!playsPerToken.take(token as string, check.expiresAt)) {
    return voiceError(429, "play_limit", "Vicki has already read this answer a few times. It’s still on screen.");
  }
  if (!appRequests.take() || !appCharacters.take(speech.text.length)) {
    return voiceError(429, "rate_limited", "Vicki’s voice is busy right now. The answer is still on screen.");
  }

  // Abort upstream if the browser goes away, or if ElevenLabs hasn't started
  // answering in time. The timer stops once audio starts streaming.
  const upstreamAbort = new AbortController();
  const onClientAbort = () => upstreamAbort.abort();
  request.signal.addEventListener("abort", onClientAbort, { once: true });
  const firstByteTimer = setTimeout(() => upstreamAbort.abort(), FIRST_BYTE_TIMEOUT_MS);
  const log = { modelId: config.modelId, chars: speech.text.length, totalChars: speech.totalChars, truncated: speech.truncated };

  const started = Date.now();
  let upstream: Response;
  try {
    upstream = await fetch(
      `https://api.elevenlabs.io/v1/text-to-speech/${config.voiceId}/stream?output_format=mp3_44100_128`,
      {
        method: "POST",
        headers: { "xi-api-key": config.apiKey, "content-type": "application/json", accept: "audio/mpeg" },
        body: JSON.stringify({ text: speech.text, model_id: config.modelId, apply_text_normalization: "auto" }),
        signal: upstreamAbort.signal,
        cache: "no-store",
      },
    );
  } catch {
    clearTimeout(firstByteTimer);
    request.signal.removeEventListener("abort", onClientAbort);
    if (request.signal.aborted) return new Response(null, { status: 499 });
    console.warn(`[voice] speak failed ${JSON.stringify({ ...log, failure: "timeout_or_network" })}`);
    return voiceError(504, "timeout", "Vicki’s voice didn’t respond in time. The answer is still on screen.");
  }
  clearTimeout(firstByteTimer);

  if (!upstream.ok || !upstream.body) {
    request.signal.removeEventListener("abort", onClientAbort);
    const detail = (await upstream.text().catch(() => "")).slice(0, 300);
    // Provider details go to the server log only, never to the browser.
    console.warn(`[voice] speak failed ${JSON.stringify({ ...log, status: upstream.status, detail })}`);
    if (upstream.status === 429) return voiceError(429, "rate_limited", "Vicki’s voice is busy right now. The answer is still on screen.");
    if (upstream.status === 401 || upstream.status === 402 || upstream.status === 403) {
      return voiceError(503, "not_configured", "Vicki’s voice isn’t available right now.");
    }
    return voiceError(502, "upstream_error", "Vicki’s voice had a problem. The answer is still on screen.");
  }

  // Metadata only: never log the answer or the spoken text.
  console.info(`[voice] speak ${JSON.stringify({ ...log, headersMs: Date.now() - started })}`);
  return new Response(upstream.body, {
    headers: {
      "content-type": "audio/mpeg",
      "cache-control": "no-store",
      // For the UI: whether only the start of the answer is spoken.
      "x-speech-truncated": speech.truncated ? "1" : "0",
      "x-speech-chars": String(speech.text.length),
      "x-speech-total-chars": String(speech.totalChars),
    },
  });
}
