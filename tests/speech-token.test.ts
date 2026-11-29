import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { describe, it } from "node:test";

import { SPEECH_TOKEN_TTL_MS, createSpeechToken, verifySpeechToken } from "@/lib/counselor/speech-token";

const secret = "test-secret-0123456789-abcdefghijklmnop";
const now = Date.UTC(2026, 10, 26, 12, 0, 0);
const answer = "The closest Ammu-Nation is on Ocean Drive [1].\n\n1. Open the map\n2. Set a waypoint";

function issue(text = answer, sources = 1, at = now) {
  const grant = createSpeechToken(text, sources, { secret, now: at });
  assert.ok(grant);
  return grant;
}

// Re-signs an edited payload with a given key, to model forgery attempts.
function forge(payload: object, key: string) {
  const part = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const signature = createHmac("sha256", key).update(`vg-speech-token.${part}`).digest("base64url");
  return `v1.${part}.${signature}`;
}

const decode = (token: string) => JSON.parse(Buffer.from(token.split(".")[1], "base64url").toString("utf8"));

describe("speech tokens", () => {
  it("round-trips, returning the signed source count and expiry", () => {
    const { token, expiresAt } = issue();
    assert.equal(expiresAt, now + SPEECH_TOKEN_TTL_MS);
    assert.deepEqual(verifySpeechToken(token, answer, { secret, now: now + 1000 }), { ok: true, sourceCount: 1, expiresAt });
  });

  it("holds a hash of the answer, not the answer", () => {
    const { token } = issue();
    const payload = decode(token);
    assert.deepEqual(Object.keys(payload).sort(), ["exp", "h", "n", "v"]);
    assert.ok(!token.includes(Buffer.from("Ammu").toString("base64url")));
    assert.ok(!JSON.stringify(payload).includes("Ammu"));
  });

  it("isn't issued without a real secret", () => {
    assert.equal(createSpeechToken(answer, 1, { secret: "" }), null);
    assert.equal(createSpeechToken(answer, 1, { secret: "too-short" }), null);
    assert.deepEqual(verifySpeechToken(issue().token, answer, { secret: "" }), { ok: false, reason: "not_configured" });
  });

  it("rejects an edited answer", () => {
    const { token } = issue();
    for (const edited of [
      `${answer} Also, Viggy says hi.`,
      answer.replace("Ocean Drive", "Vice Beach"),
      answer.trim() + " ",
      answer.normalize("NFD").replace("1.", "1)"),
      "",
    ]) {
      assert.deepEqual(verifySpeechToken(token, edited, { secret, now }), { ok: false, reason: "answer_mismatch" }, JSON.stringify(edited));
    }
  });

  it("rejects a token issued for a different answer", () => {
    const other = issue("A different answer.", 0).token;
    assert.deepEqual(verifySpeechToken(other, answer, { secret, now }), { ok: false, reason: "answer_mismatch" });
  });

  it("rejects tampered tokens", () => {
    const { token } = issue();
    const [, payloadPart, signaturePart] = token.split(".");
    const flip = (text: string, at: number) => text.slice(0, at) + (text[at] === "A" ? "B" : "A") + text.slice(at + 1);
    const payload = decode(token);

    // Changed payload fields with the original signature.
    for (const changed of [{ ...payload, n: 8 }, { ...payload, exp: payload.exp + 60_000 }, { ...payload, h: issue("other").token.split(".")[1] }]) {
      const part = Buffer.from(JSON.stringify(changed)).toString("base64url");
      assert.deepEqual(verifySpeechToken(`v1.${part}.${signaturePart}`, answer, { secret, now }), { ok: false, reason: "bad_signature" });
    }
    // Flipped characters anywhere in the payload or signature, including the
    // last signature character (whose low bits base64url decoding ignores).
    for (const at of [0, 10, payloadPart.length - 1]) {
      assert.equal(verifySpeechToken(`v1.${flip(payloadPart, at)}.${signaturePart}`, answer, { secret, now }).ok, false);
    }
    for (const at of [0, 20, signaturePart.length - 1]) {
      assert.deepEqual(verifySpeechToken(`v1.${payloadPart}.${flip(signaturePart, at)}`, answer, { secret, now }), { ok: false, reason: "bad_signature" });
    }
    // Re-signed with the wrong key.
    assert.deepEqual(verifySpeechToken(forge({ ...payload, n: 0 }, "attacker-secret-0123456789-abcdefgh"), answer, { secret, now }), {
      ok: false,
      reason: "bad_signature",
    });
    // A token signed by a different deployment's secret.
    const elsewhere = createSpeechToken(answer, 1, { secret: `${secret}-other`, now })!.token;
    assert.deepEqual(verifySpeechToken(elsewhere, answer, { secret, now }), { ok: false, reason: "bad_signature" });
  });

  it("rejects expired tokens", () => {
    const { token, expiresAt } = issue();
    assert.equal(verifySpeechToken(token, answer, { secret, now: expiresAt - 1 }).ok, true);
    assert.deepEqual(verifySpeechToken(token, answer, { secret, now: expiresAt }), { ok: false, reason: "expired" });
    assert.deepEqual(verifySpeechToken(token, answer, { secret, now: expiresAt + 86_400_000 }), { ok: false, reason: "expired" });
  });

  it("rejects a correctly signed token that claims to live longer than the TTL", () => {
    const payload = { ...decode(issue().token), exp: now + 24 * 3_600_000 };
    assert.deepEqual(verifySpeechToken(forge(payload, secret), answer, { secret, now }), { ok: false, reason: "malformed" });
  });

  it("rejects malformed tokens", () => {
    const { token } = issue();
    const [, payloadPart, signaturePart] = token.split(".");
    for (const bad of [
      undefined,
      null,
      42,
      {},
      "",
      "v1.",
      "v1..",
      token.replace("v1.", "v2."),
      `v1.${payloadPart}`,
      `v1.${payloadPart}.${signaturePart}.extra`,
      `v1.${payloadPart}.${signaturePart.slice(1)}`,
      `v1.${payloadPart}=.${signaturePart}`,
      `v1.${payloadPart}.${signaturePart}=`,
      `v1.${"A".repeat(600)}.${signaturePart}`,
      ` ${token}`,
    ]) {
      assert.deepEqual(verifySpeechToken(bad, answer, { secret, now }), { ok: false, reason: "malformed" }, JSON.stringify(bad));
    }
  });

  it("rejects correctly signed payloads with bad fields", () => {
    const valid = decode(issue().token);
    for (const payload of [
      { ...valid, v: 2 },
      { ...valid, n: -1 },
      { ...valid, n: 9 },
      { ...valid, n: 1.5 },
      { ...valid, n: "1" },
      { ...valid, exp: "soon" },
      { ...valid, h: "short" },
      { v: 1, n: 1, exp: valid.exp },
      [],
      "string",
    ]) {
      assert.deepEqual(verifySpeechToken(forge(payload, secret), answer, { secret, now }), { ok: false, reason: "malformed" }, JSON.stringify(payload));
    }
  });

  it("refuses to sign an impossible source count", () => {
    assert.throws(() => createSpeechToken(answer, 9, { secret, now }), RangeError);
    assert.throws(() => createSpeechToken(answer, -1, { secret, now }), RangeError);
  });
});
