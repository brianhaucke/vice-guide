import "server-only";

import { createHash, createHmac, timingSafeEqual } from "node:crypto";

import { MAX_SOURCES, type SpeechGrant } from "./shared";

// Signed proof that an answer came from /api/ask, so /api/voice/speak only
// speaks counselor answers and can't be used as a general text-to-speech API.
// Stateless: no database or session. The token is
//
//   v1.<payload>.<signature>     (both parts base64url)
//
// payload   = JSON {v: 1, h: sha256(answer UTF-8), n: source count, exp: unix ms}
// signature = HMAC-SHA256(VOICE_SPEECH_SECRET, "vg-speech-token." + payload part)
//
// The answer itself isn't in the token; the client sends it back alongside,
// and verification checks its hash. Everything the speech route uses besides
// the answer text (the source count) comes from the signed payload.

export const SPEECH_TOKEN_TTL_MS = 15 * 60 * 1000;

const VERSION = 1;
const PREFIX = "v1.";
const SIGNING_CONTEXT = "vg-speech-token.";
const MIN_SECRET_LENGTH = 32;
const MAX_TOKEN_LENGTH = 512;
const CLOCK_SKEW_MS = 60 * 1000;
const B64URL = /^[A-Za-z0-9_-]+$/;
const SHA256_B64URL = /^[A-Za-z0-9_-]{43}$/;

export type SpeechTokenFailure = "not_configured" | "malformed" | "bad_signature" | "expired" | "answer_mismatch";

export type SpeechTokenCheck =
  | { ok: true; sourceCount: number; expiresAt: number }
  | { ok: false; reason: SpeechTokenFailure };

type Options = { secret?: string; now?: number };

// The signing key, or null when VOICE_SPEECH_SECRET is missing or too short
// to be a real secret (e.g. `openssl rand -base64 32`).
function signingSecret(override?: string): string | null {
  const secret = (override ?? process.env.VOICE_SPEECH_SECRET)?.trim();
  return secret && secret.length >= MIN_SECRET_LENGTH ? secret : null;
}

function answerHash(answer: string): string {
  return createHash("sha256").update(answer, "utf8").digest("base64url");
}

function sign(secret: string, payloadPart: string): string {
  return createHmac("sha256", secret).update(SIGNING_CONTEXT + payloadPart).digest("base64url");
}

// Timing-safe string comparison. Compares the base64url text itself, not the
// decoded bytes: base64url has several spellings of the same bytes, and only
// the exact canonical string is accepted.
function sameText(a: string, b: string): boolean {
  const left = Buffer.from(a, "utf8");
  const right = Buffer.from(b, "utf8");
  return left.length === right.length && timingSafeEqual(left, right);
}

export function createSpeechToken(answer: string, sourceCount: number, options: Options = {}): SpeechGrant | null {
  const secret = signingSecret(options.secret);
  if (!secret) return null;
  if (!Number.isInteger(sourceCount) || sourceCount < 0 || sourceCount > MAX_SOURCES) {
    throw new RangeError("sourceCount out of range");
  }
  const expiresAt = (options.now ?? Date.now()) + SPEECH_TOKEN_TTL_MS;
  const payload = { v: VERSION, h: answerHash(answer), n: sourceCount, exp: expiresAt };
  const payloadPart = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const signaturePart = sign(secret, payloadPart);
  return { token: `${PREFIX}${payloadPart}.${signaturePart}`, expiresAt };
}

// Checks, in order: the token's shape, its signature (before reading anything
// in it), its expiry, and that `answer` is exactly the answer it was issued for.
export function verifySpeechToken(token: unknown, answer: string, options: Options = {}): SpeechTokenCheck {
  const secret = signingSecret(options.secret);
  if (!secret) return { ok: false, reason: "not_configured" };

  if (typeof token !== "string" || token.length > MAX_TOKEN_LENGTH || !token.startsWith(PREFIX)) {
    return { ok: false, reason: "malformed" };
  }
  const parts = token.slice(PREFIX.length).split(".");
  if (parts.length !== 2 || !B64URL.test(parts[0]) || !SHA256_B64URL.test(parts[1])) {
    return { ok: false, reason: "malformed" };
  }
  const [payloadPart, signaturePart] = parts;

  if (!sameText(signaturePart, sign(secret, payloadPart))) {
    return { ok: false, reason: "bad_signature" };
  }

  // Signed by us, so a bad payload here means a bug or an old format; still
  // validate every field rather than trusting it.
  let payload: unknown;
  try {
    payload = JSON.parse(Buffer.from(payloadPart, "base64url").toString("utf8"));
  } catch {
    return { ok: false, reason: "malformed" };
  }
  const { v, h, n, exp } = (payload ?? {}) as Record<string, unknown>;
  if (
    v !== VERSION ||
    typeof h !== "string" ||
    !SHA256_B64URL.test(h) ||
    !Number.isInteger(n) ||
    (n as number) < 0 ||
    (n as number) > MAX_SOURCES ||
    !Number.isInteger(exp)
  ) {
    return { ok: false, reason: "malformed" };
  }

  const now = options.now ?? Date.now();
  const expiresAt = exp as number;
  if (expiresAt <= now) return { ok: false, reason: "expired" };
  // A token can't outlive the TTL, even if the secret were reused elsewhere.
  if (expiresAt > now + SPEECH_TOKEN_TTL_MS + CLOCK_SKEW_MS) return { ok: false, reason: "malformed" };

  if (!sameText(answerHash(answer), h)) {
    return { ok: false, reason: "answer_mismatch" };
  }
  return { ok: true, sourceCount: n as number, expiresAt };
}
