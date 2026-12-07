// Route tests for /api/ask's request checks: the cross-site (Origin) check and
// the per-minute and daily limits. OpenAI is replaced by a fetch stub; nothing
// leaves the machine. The limits live in the route module, and this file runs
// in its own process, so they start from zero here.
import assert from "node:assert/strict";
import { after, beforeEach, describe, it, mock } from "node:test";

import { POST as ask } from "@/app/api/ask/route";
import type { AskResponse } from "@/lib/counselor/shared";

const env = process.env as Record<string, string | undefined>;
Object.assign(env, {
  NODE_ENV: "production",
  OPENAI_API_KEY: "sk-test-openai",
  OPENAI_BASE_URL: "https://openai.test/v1",
});
delete env.VOICE_ENABLED;

// --- fetch stub --------------------------------------------------------------

let upstreamCalls = 0;
const realFetch = globalThis.fetch;
globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = input instanceof Request ? input.url : String(input);
  // The OpenAI SDK fetches a data: URL internally to detect platform support.
  if (url.startsWith("data:")) return realFetch(input, init);
  upstreamCalls += 1;
  return new Response(
    JSON.stringify({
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
          content: [{ type: "output_text", text: "Try the docks.", annotations: [] }],
        },
      ],
      usage: { input_tokens: 1, output_tokens: 1, total_tokens: 2, output_tokens_details: { reasoning_tokens: 0 } },
    }),
    { status: 200, headers: { "content-type": "application/json" } },
  );
}) as typeof fetch;

const realWarn = console.warn;
const realInfo = console.info;
console.warn = () => {};
console.info = () => {};

after(() => {
  globalThis.fetch = realFetch;
  console.warn = realWarn;
  console.info = realInfo;
});

beforeEach(() => {
  upstreamCalls = 0;
});

// Each request uses its own client IP unless a test says otherwise, so the
// per-minute limit doesn't interfere.
let ipCounter = 0;
const newIp = () => `198.51.100.${++ipCounter}`;

function askRequest(options: { origin?: string; host?: string; ip?: string } = {}) {
  const headers: Record<string, string> = {
    host: options.host ?? "localhost:3000",
    "content-type": "application/json",
    "x-forwarded-for": options.ip ?? newIp(),
  };
  if (options.origin !== undefined) headers.origin = options.origin;
  return new Request("http://localhost:3000/api/ask", {
    method: "POST",
    headers,
    body: JSON.stringify({ mode: "quick", messages: [{ role: "user", content: "How do I make money early?" }] }),
  });
}

async function body(response: Response) {
  return (await response.json()) as AskResponse;
}

// --- Origin check ------------------------------------------------------------

describe("/api/ask origin check", () => {
  it("answers same-site browser requests", async () => {
    const response = await ask(askRequest({ origin: "http://localhost:3000" }));
    assert.equal(response.status, 200);
    assert.equal((await body(response)).ok, true);
    assert.equal(upstreamCalls, 1);
  });

  it("answers same-site requests on a deployed host", async () => {
    const response = await ask(askRequest({ origin: "https://vice-guide.example", host: "vice-guide.example" }));
    assert.equal(response.status, 200);
    assert.equal(upstreamCalls, 1);
  });

  it("answers requests with no Origin header (left to the rate limits)", async () => {
    const response = await ask(askRequest());
    assert.equal(response.status, 200);
    assert.equal(upstreamCalls, 1);
  });

  for (const [label, origin] of [
    ["another site", "https://evil.example"],
    ["the same host on another port", "http://localhost:4000"],
    ["a lookalike host", "http://localhost:3000.evil.example"],
    ["an opaque origin", "null"],
    ["a malformed origin", "not a url"],
  ] as const) {
    it(`refuses ${label} before reading the body or calling OpenAI`, async () => {
      const response = await ask(askRequest({ origin }));
      assert.equal(response.status, 403);
      assert.equal(response.headers.get("cache-control"), "no-store");
      const result = await body(response);
      assert.ok(!result.ok);
      assert.equal(result.error.code, "bad_origin");
      assert.equal(upstreamCalls, 0);
    });
  }

  it("doesn't count refused cross-site requests against the client's limit", async () => {
    const ip = newIp();
    for (let i = 0; i < 10; i += 1) {
      assert.equal((await ask(askRequest({ ip, origin: "https://evil.example" }))).status, 403);
    }
    assert.equal((await ask(askRequest({ ip, origin: "http://localhost:3000" }))).status, 200);
  });
});

// --- Limits ------------------------------------------------------------------

describe("/api/ask limits", () => {
  it("tells a fast client to wait a moment, with the per-minute code", async () => {
    const ip = newIp();
    for (let i = 0; i < 6; i += 1) assert.equal((await ask(askRequest({ ip }))).status, 200);

    const response = await ask(askRequest({ ip }));
    assert.equal(response.status, 429);
    const result = await body(response);
    assert.ok(!result.ok);
    assert.equal(result.error.code, "rate_limited");
    assert.match(result.error.message, /faster than Vicki can answer/);
    assert.ok(result.error.retryAfterSeconds! >= 1 && result.error.retryAfterSeconds! <= 60);
    assert.equal(upstreamCalls, 6);
  });

  it("reports the app-wide daily cap with its own code and message", async () => {
    // A fresh fake day, so earlier tests' questions don't count. Date only.
    mock.timers.enable({ apis: ["Date"], now: Date.UTC(2031, 0, 1, 18) });
    try {
      for (let i = 0; i < 45; i += 1) assert.equal((await ask(askRequest())).status, 200);

      const response = await ask(askRequest());
      assert.equal(response.status, 429);
      const result = await body(response);
      assert.ok(!result.ok);
      assert.equal(result.error.code, "daily_limit");
      assert.equal(result.error.message, "Vice Guide has reached its daily question limit. Please try again tomorrow.");
      assert.doesNotMatch(result.error.message, /faster/);
      // Six hours until midnight UTC.
      assert.equal(result.error.retryAfterSeconds, 6 * 3600);
      assert.equal(upstreamCalls, 45);
    } finally {
      mock.timers.reset();
    }
  });

  it("starts a new daily count the next day", async () => {
    mock.timers.enable({ apis: ["Date"], now: Date.UTC(2031, 0, 2, 9) });
    try {
      assert.equal((await ask(askRequest())).status, 200);
    } finally {
      mock.timers.reset();
    }
  });
});
