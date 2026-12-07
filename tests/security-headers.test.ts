// Checks the security headers next.config.ts asks Next to send. The built app
// is checked separately (see the hardening report); this guards the config.
import assert from "node:assert/strict";
import { describe, it } from "node:test";

// Loaded by file URL: "next.config" looks like it already has an extension, so
// the test resolver wouldn't add ".ts". The cast keeps it type-checked.
const { default: nextConfig, securityHeaders } = (await import(
  new URL("../next.config.ts", import.meta.url).href
)) as typeof import("@/next.config");

const header = (key: string) => securityHeaders.find((entry) => entry.key === key)?.value;

describe("next.config security headers", () => {
  it("doesn't advertise the framework", () => {
    assert.equal(nextConfig.poweredByHeader, false);
  });

  it("applies the headers to every path", async () => {
    const rules = await nextConfig.headers!();
    assert.deepEqual(rules, [{ source: "/:path*", headers: securityHeaders }]);
  });

  it("blocks framing by other sites", () => {
    assert.equal(header("X-Frame-Options"), "DENY");
    assert.equal(header("Content-Security-Policy"), "frame-ancestors 'none'");
  });

  it("turns off MIME sniffing and limits referrers", () => {
    assert.equal(header("X-Content-Type-Options"), "nosniff");
    assert.equal(header("Referrer-Policy"), "strict-origin-when-cross-origin");
  });

  it("allows the microphone for this site only", () => {
    const policy = header("Permissions-Policy") ?? "";
    assert.match(policy, /(^|, )microphone=\(self\)(,|$)/);
    assert.match(policy, /(^|, )camera=\(\)(,|$)/);
  });

  it("keeps the CSP to frame-ancestors only, so scripts, styles and fonts aren't restricted", () => {
    assert.doesNotMatch(header("Content-Security-Policy") ?? "", /script-src|default-src|style-src/);
  });
});
