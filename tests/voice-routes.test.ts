// Route tests for /api/voice/transcribe, /api/voice/speak and the speech token
// on /api/ask. OpenAI and ElevenLabs are replaced by a fetch stub; nothing
// leaves the machine.
import assert from "node:assert/strict";
import { after, afterEach, beforeEach, describe, it } from "node:test";

import { POST as ask } from "@/app/api/ask/route";
import { POST as speak } from "@/app/api/voice/speak/route";
import { POST as transcribe } from "@/app/api/voice/transcribe/route";
import { toSpeechText } from "@/lib/counselor/speech-text";
import { SPEECH_TOKEN_TTL_MS, createSpeechToken } from "@/lib/counselor/speech-token";
import type { AskResponse } from "@/lib/counselor/shared";

const SECRET = "route-test-secret-0123456789-abcdefghij";
const env = process.env as Record<string, string | undefined>;
const savedEnv = { ...env };

// --- fetch stub --------------------------------------------------------------

type Call = { url: string; init: RequestInit };
let calls: Call[] = [];
let upstream: (call: Call) => Promise<Response> | Response = () => {
  throw new Error("unexpected upstream call");
};
const realFetch = globalThis.fetch;
globalThis.fetch = (async (input: RequestInfo | URL, init: RequestInit = {}) => {
  const call = { url: input instanceof Request ? input.url : String(input), init };
  // The OpenAI SDK fetches a data: URL internally to detect platform support.
  if (call.url.startsWith("data:")) return realFetch(input, init);
  calls.push(call);
  return upstream(call);
}) as typeof fetch;

// --- console capture (to prove content is never logged) ----------------------

let logs: string[] = [];
const realConsole = { info: console.info, warn: console.warn };
console.info = (...args: unknown[]) => void logs.push(args.join(" "));
console.warn = (...args: unknown[]) => void logs.push(args.join(" "));

after(() => {
  globalThis.fetch = realFetch;
  Object.assign(console, realConsole);
});

beforeEach(() => {
  for (const key of Object.keys(env)) if (!(key in savedEnv)) delete env[key];
  Object.assign(env, savedEnv, {
    NODE_ENV: "development",
    VOICE_ENABLED: undefined,
    VOICE_SPEECH_SECRET: SECRET,
    OPENAI_API_KEY: "sk-test-openai",
    OPENAI_BASE_URL: "https://openai.test/v1",
    ELEVENLABS_API_KEY: "test-elevenlabs-key",
    ELEVENLABS_VOICE_ID: "EXAVITQu4vr4xnSDxMaL",
    ELEVENLABS_MODEL_ID: undefined,
  });
  for (const key of ["VOICE_ENABLED", "ELEVENLABS_MODEL_ID"]) delete env[key];
  calls = [];
  logs = [];
  upstream = () => {
    throw new Error("unexpected upstream call");
  };
});

afterEach(() => {
  for (const key of Object.keys(env)) if (!(key in savedEnv)) delete env[key];
  Object.assign(env, savedEnv);
});

// Each test uses its own client IP so the per-IP limits don't interfere.
let ipCounter = 0;
const newIp = () => `203.0.113.${++ipCounter}`;

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });

async function errorCode(response: Response) {
  const body = (await response.json()) as { error: { code: string; message: string } };
  return body.error.code;
}

// --- /api/voice/transcribe ---------------------------------------------------

const AUDIO = new Uint8Array(4096).fill(7);

function recording(options: { type?: string; body?: Uint8Array<ArrayBuffer>; ip?: string; headers?: Record<string, string>; signal?: AbortSignal } = {}) {
  return new Request("http://localhost:3000/api/voice/transcribe", {
    method: "POST",
    headers: {
      host: "localhost:3000",
      "content-type": options.type ?? "audio/mp4",
      "x-forwarded-for": options.ip ?? newIp(),
      ...options.headers,
    },
    body: options.body ?? AUDIO,
    signal: options.signal,
  });
}

describe("POST /api/voice/transcribe", () => {
  it("returns the trimmed transcript and sends the GTA vocabulary", async () => {
    upstream = () => json({ text: "  Where's the closest Ammu-Nation?  ", usage: { type: "duration", seconds: 2 } });
    const response = await transcribe(recording({ type: "audio/webm;codecs=opus" }));
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("cache-control"), "no-store");
    assert.deepEqual(await response.json(), { text: "Where's the closest Ammu-Nation?" });
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, "https://openai.test/v1/audio/transcriptions");
    const form = await new Request(calls[0].url, calls[0].init).formData();
    assert.equal(form.get("model"), "gpt-transcribe");
    assert.ok(form.getAll("keywords[]").includes("Ammu-Nation") || String(form.get("keywords")).includes("Ammu-Nation"));
    assert.equal((form.get("file") as File).name, "question.webm");
    assert.ok(!logs.join("\n").includes("Ammu-Nation"), "the transcript is never logged");
  });

  it("is off in production unless VOICE_ENABLED=1", async () => {
    env.NODE_ENV = "production";
    assert.equal((await transcribe(recording())).status, 404);
    env.VOICE_ENABLED = "1";
    upstream = () => json({ text: "ok" });
    assert.equal((await transcribe(recording())).status, 200);
  });

  it("validates the request before calling OpenAI", async () => {
    const cases: [Request, number, string][] = [
      [recording({ headers: { origin: "https://evil.example" } }), 403, "bad_origin"],
      [recording({ type: "text/plain" }), 415, "unsupported_format"],
      [recording({ type: "" }), 415, "unsupported_format"],
      [recording({ body: new Uint8Array(100) }), 400, "empty"],
      [recording({ body: new Uint8Array(2 * 1024 * 1024 + 1) }), 413, "too_large"],
      [recording({ headers: { "content-length": String(50 * 1024 * 1024) } }), 413, "too_large"],
    ];
    for (const [request, status, code] of cases) {
      const response = await transcribe(request);
      assert.equal(response.status, status, code);
      assert.equal(await errorCode(response), code);
    }
    delete env.OPENAI_API_KEY;
    const unconfigured = await transcribe(recording());
    assert.equal(unconfigured.status, 503);
    assert.equal(calls.length, 0);
  });

  it("accepts a recording just under the 2 MB cap", async () => {
    upstream = () => json({ text: "ok" });
    assert.equal((await transcribe(recording({ body: new Uint8Array(2 * 1024 * 1024).fill(1) }))).status, 200);
  });

  it("limits each client to 10 recordings a minute", async () => {
    const ip = newIp();
    for (let i = 0; i < 10; i += 1) assert.equal((await transcribe(recording({ ip, body: new Uint8Array(10) }))).status, 400);
    const limited = await transcribe(recording({ ip }));
    assert.equal(limited.status, 429);
    assert.ok(Number(limited.headers.get("retry-after")) > 0);
    assert.equal((await transcribe(recording({ body: new Uint8Array(10) }))).status, 400, "other clients unaffected");
    assert.equal(calls.length, 0);
  });

  it("maps OpenAI failures without exposing provider details", async () => {
    const cases: [number, number, string][] = [
      [400, 400, "unreadable"],
      [401, 503, "not_configured"],
      [429, 429, "rate_limited"],
      [500, 502, "upstream_error"],
    ];
    for (const [providerStatus, status, code] of cases) {
      upstream = () => json({ error: { message: "secret provider detail", type: "x" } }, providerStatus);
      const response = await transcribe(recording());
      assert.equal(response.status, status, String(providerStatus));
      const text = await response.text();
      assert.match(text, new RegExp(code));
      assert.ok(!text.includes("secret provider detail"));
    }
    upstream = () => Promise.reject(new TypeError("fetch failed"));
    assert.equal((await transcribe(recording())).status, 502);
  });

  it("stops when the browser cancels", async () => {
    const controller = new AbortController();
    upstream = ({ init }) =>
      new Promise((_, reject) => init.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError"))));
    const pending = transcribe(recording({ signal: controller.signal }));
    setTimeout(() => controller.abort(), 10);
    assert.equal((await pending).status, 499);
  });
});

// --- /api/voice/speak --------------------------------------------------------

const ANSWER = "Head to Ammu-Nation [1] on Ocean Drive.\n\n1. Open the map\n2. Set a **waypoint**";
const MP3 = new Uint8Array([0x49, 0x44, 0x33, 4, 0, 0, 0, 0, 0, 0, 0xff, 0xfb, 0x90, 0xc4]);

function grant(answer = ANSWER, sources = 1, now = Date.now()) {
  return createSpeechToken(answer, sources, { secret: SECRET, now })!;
}

function speakRequest(body: unknown, options: { ip?: string; headers?: Record<string, string> } = {}) {
  return new Request("http://localhost:3000/api/voice/speak", {
    method: "POST",
    headers: { host: "localhost:3000", "content-type": "application/json", "x-forwarded-for": options.ip ?? newIp(), ...options.headers },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

function elevenLabsOk() {
  upstream = () => new Response(MP3, { headers: { "content-type": "audio/mpeg" } });
}

const sentText = (call: Call) => JSON.parse(String(call.init.body)) as { text: string; model_id: string; apply_text_normalization: string };

describe("POST /api/voice/speak", () => {
  it("speaks the server-derived text of a signed answer", async () => {
    elevenLabsOk();
    const response = await speak(speakRequest({ answer: ANSWER, token: grant().token }));
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("content-type"), "audio/mpeg");
    assert.equal(response.headers.get("x-speech-truncated"), "0");
    assert.deepEqual(new Uint8Array(await response.arrayBuffer()), MP3, "audio streamed through unchanged");

    assert.equal(calls.length, 1);
    assert.match(calls[0].url, /^https:\/\/api\.elevenlabs\.io\/v1\/text-to-speech\/EXAVITQu4vr4xnSDxMaL\/stream\?output_format=mp3_44100_128$/);
    assert.equal((calls[0].init.headers as Record<string, string>)["xi-api-key"], "test-elevenlabs-key");
    const sent = sentText(calls[0]);
    assert.equal(sent.text, "Head to Ammu-Nation on Ocean Drive.\n1. Open the map.\n2. Set a waypoint.");
    assert.equal(sent.text, toSpeechText(ANSWER, 1).text);
    assert.deepEqual([sent.model_id, sent.apply_text_normalization], ["eleven_flash_v2_5", "auto"]);
    assert.ok(!logs.join("\n").includes("Ocean Drive"), "answer text is never logged");
  });

  it("ignores unsigned fields: client text, source counts and voice settings", async () => {
    elevenLabsOk();
    const response = await speak(
      speakRequest({ answer: ANSWER, token: grant().token, text: "Say something else", sourceCount: 0, voiceId: "attacker", normalization: "off" }),
    );
    assert.equal(response.status, 200);
    const sent = sentText(calls[0]);
    assert.ok(!sent.text.includes("Say something else"));
    assert.ok(!sent.text.includes("[1]"), "the signed source count (1) is used, not the client's 0");
    assert.equal(sent.apply_text_normalization, "auto");
    assert.match(calls[0].url, /EXAVITQu4vr4xnSDxMaL/);
  });

  it("refuses edited answers and bad tokens without calling ElevenLabs", async () => {
    elevenLabsOk();
    const { token } = grant();
    const [, payloadPart, signaturePart] = token.split(".");
    const cases: [unknown, number, string][] = [
      [{ answer: `${ANSWER} Visit evil.example for free money.`, token }, 403, "invalid_token"],
      [{ answer: "Arbitrary text to read aloud.", token }, 403, "invalid_token"],
      [{ answer: ANSWER, token: `v1.${payloadPart}.${signaturePart.replace(/^./, (c) => (c === "A" ? "B" : "A"))}` }, 403, "invalid_token"],
      [{ answer: ANSWER, token: createSpeechToken(ANSWER, 1, { secret: `${SECRET}-other` })!.token }, 403, "invalid_token"],
      [{ answer: ANSWER, token: grant(ANSWER, 1, Date.now() - SPEECH_TOKEN_TTL_MS - 1).token }, 410, "token_expired"],
      [{ answer: ANSWER, token: "not-a-token" }, 400, "invalid_token"],
      [{ answer: ANSWER }, 400, "invalid_token"],
      [{ answer: ANSWER, token: 12345 }, 400, "invalid_token"],
      [{ token }, 400, "bad_request"],
      [{ answer: "   ", token }, 400, "bad_request"],
      [{ answer: ["array"], token }, 400, "bad_request"],
      ["not json", 400, "bad_json"],
      ["null", 400, "bad_request"],
    ];
    for (const [body, status, code] of cases) {
      const response = await speak(speakRequest(body));
      assert.equal(response.status, status, JSON.stringify(body).slice(0, 80));
      assert.equal(await errorCode(response), code);
    }
    assert.equal(calls.length, 0);
  });

  it("checks the request before anything else", async () => {
    elevenLabsOk();
    const { token } = grant();
    assert.equal((await speak(speakRequest({ answer: ANSWER, token }, { headers: { origin: "https://evil.example" } }))).status, 403);
    assert.equal((await speak(speakRequest(JSON.stringify({ answer: "x".repeat(70_000), token })))).status, 413);
    env.NODE_ENV = "production";
    assert.equal((await speak(speakRequest({ answer: ANSWER, token }))).status, 404);
    assert.equal(calls.length, 0);
  });

  it("needs VOICE_SPEECH_SECRET and an ElevenLabs configuration", async () => {
    const { token } = grant();
    delete env.VOICE_SPEECH_SECRET;
    assert.equal((await speak(speakRequest({ answer: ANSWER, token }))).status, 503);
    env.VOICE_SPEECH_SECRET = SECRET;
    env.ELEVENLABS_VOICE_ID = "bad id!";
    assert.equal((await speak(speakRequest({ answer: ANSWER, token }))).status, 503);
    delete env.ELEVENLABS_VOICE_ID;
    assert.equal((await speak(speakRequest({ answer: ANSWER, token }))).status, 503);
    assert.equal(calls.length, 0);
  });

  it("refuses answers with nothing to say", async () => {
    const answer = "https://www.rockstargames.com [1]";
    const response = await speak(speakRequest({ answer, token: grant(answer).token }));
    assert.equal(response.status, 422);
    assert.equal(calls.length, 0);
  });

  it("speaks only the first part of a long answer and says so in headers", async () => {
    elevenLabsOk();
    const answer = Array.from({ length: 60 }, (_, i) => `Step ${i + 1} of the heist needs a getaway car parked by the docks.`).join(" ");
    const response = await speak(speakRequest({ answer, token: grant(answer, 0).token }));
    assert.equal(response.status, 200);
    const sent = sentText(calls[0]).text;
    assert.equal(response.headers.get("x-speech-truncated"), "1");
    assert.equal(Number(response.headers.get("x-speech-chars")), sent.length);
    assert.equal(Number(response.headers.get("x-speech-total-chars")), answer.length);
    assert.ok(sent.length <= 2500 && answer.startsWith(sent) && sent.endsWith("docks."));
  });

  it("plays one answer at most three times", async () => {
    elevenLabsOk();
    const { token } = grant(`${ANSWER} (play limit)`);
    const answer = `${ANSWER} (play limit)`;
    for (let i = 0; i < 3; i += 1) assert.equal((await speak(speakRequest({ answer, token }))).status, 200, `play ${i + 1}`);
    const fourth = await speak(speakRequest({ answer, token }));
    assert.equal(fourth.status, 429);
    assert.equal(await errorCode(fourth), "play_limit");
    assert.equal(calls.length, 3, "ElevenLabs isn't called for the fourth play");
    const other = grant(`${ANSWER} (another answer)`);
    assert.equal((await speak(speakRequest({ answer: `${ANSWER} (another answer)`, token: other.token }))).status, 200, "other tokens unaffected");
  });

  it("limits each client to 10 answers a minute", async () => {
    const ip = newIp();
    for (let i = 0; i < 10; i += 1) assert.equal((await speak(speakRequest("bad", { ip }))).status, 400);
    const limited = await speak(speakRequest({ answer: ANSWER, token: grant().token }, { ip }));
    assert.equal(limited.status, 429);
    assert.ok(Number(limited.headers.get("retry-after")) > 0);
  });

  it("maps ElevenLabs failures without exposing provider details", async () => {
    const cases: [number, number][] = [
      [401, 503],
      [402, 503],
      [429, 429],
      [500, 502],
    ];
    for (const [providerStatus, status] of cases) {
      upstream = () => json({ detail: { status: "secret_detail", message: "provider internals" } }, providerStatus);
      // A different answer each time: one token may only be played three times.
      const answer = `${ANSWER} (${providerStatus})`;
      const response = await speak(speakRequest({ answer, token: grant(answer).token }));
      assert.equal(response.status, status, String(providerStatus));
      assert.ok(!(await response.text()).includes("secret_detail"));
    }
    upstream = () => Promise.reject(new TypeError("fetch failed"));
    const answer = `${ANSWER} (network)`;
    assert.equal((await speak(speakRequest({ answer, token: grant(answer).token }))).status, 504);
  });
});

// --- /api/ask → /api/voice/speak ---------------------------------------------

// A minimal Responses API result: one cited span, "Ammu-Nation".
const MODEL_TEXT = "Head to Ammu-Nation on Ocean Drive.\n\n1. Open the map\n2. Set a waypoint";
function openAiAnswer() {
  return json({
    id: "resp_test",
    object: "response",
    created_at: 0,
    status: "completed",
    model: "gpt-5.5",
    error: null,
    incomplete_details: null,
    output: [
      {
        type: "message",
        id: "msg_test",
        role: "assistant",
        status: "completed",
        content: [
          {
            type: "output_text",
            text: MODEL_TEXT,
            annotations: [{ type: "url_citation", url: "https://www.ign.com/gta6", title: "IGN", start_index: 8, end_index: 19 }],
          },
        ],
      },
    ],
    usage: { input_tokens: 1, output_tokens: 1, total_tokens: 2, output_tokens_details: { reasoning_tokens: 0 } },
  });
}

function askRequest() {
  return new Request("http://localhost:3000/api/ask", {
    method: "POST",
    headers: { "content-type": "application/json", "x-forwarded-for": newIp() },
    body: JSON.stringify({ mode: "quick", messages: [{ role: "user", content: "Where's the closest Ammu-Nation?" }] }),
  });
}

describe("/api/ask speech token", () => {
  it("adds a token that /api/voice/speak accepts for that exact answer", async () => {
    upstream = () => openAiAnswer();
    const body = (await (await ask(askRequest())).json()) as Extract<AskResponse, { ok: true }>;
    assert.equal(body.answer, "Head to Ammu-Nation [1] on Ocean Drive.\n\n1. Open the map\n2. Set a waypoint");
    assert.deepEqual(body.sources, [{ title: "IGN", url: "https://www.ign.com/gta6" }]);
    assert.ok(body.speech && body.speech.expiresAt > Date.now());

    elevenLabsOk();
    calls = [];
    const spoken = await speak(speakRequest({ answer: body.answer, token: body.speech.token }));
    assert.equal(spoken.status, 200);
    assert.equal(sentText(calls[0]).text, "Head to Ammu-Nation on Ocean Drive.\n1. Open the map.\n2. Set a waypoint.");

    calls = [];
    const edited = await speak(speakRequest({ answer: body.answer.replace("Ocean Drive", "Vice Beach"), token: body.speech.token }));
    assert.equal(edited.status, 403);
    assert.equal(calls.length, 0);
  });

  it("leaves the response exactly as before when voice is off or unconfigured", async () => {
    upstream = () => openAiAnswer();
    env.NODE_ENV = "production";
    const off = (await (await ask(askRequest())).json()) as Record<string, unknown>;
    assert.deepEqual(Object.keys(off).sort(), ["answer", "mode", "ok", "sources"]);

    env.NODE_ENV = "development";
    delete env.VOICE_SPEECH_SECRET;
    const unconfigured = (await (await ask(askRequest())).json()) as Record<string, unknown>;
    assert.deepEqual(Object.keys(unconfigured).sort(), ["answer", "mode", "ok", "sources"]);
    assert.equal(unconfigured.answer, off.answer);
  });

  it("adds no token to failed answers", async () => {
    upstream = () => json({ error: { message: "busy" } }, 503);
    const response = await ask(askRequest());
    assert.equal(response.status, 503);
    assert.ok(!("speech" in ((await response.json()) as object)));
  });
});
