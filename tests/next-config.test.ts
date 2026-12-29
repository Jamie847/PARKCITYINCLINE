import assert from "node:assert/strict";
import { test } from "node:test";
import config from "../next.config";

test("every path sends the browser security headers", async () => {
  const rules = (await config.headers?.()) ?? [];
  assert.deepEqual(
    rules.map(({ source }) => source),
    ["/:path*"],
  );
  const headers = new Map(rules[0].headers.map(({ key, value }) => [key, value]));
  assert.match(headers.get("Content-Security-Policy")!, /frame-ancestors 'none'/);
  assert.equal(headers.get("X-Frame-Options"), "DENY");
  assert.equal(headers.get("X-Content-Type-Options"), "nosniff");
  assert.match(headers.get("Strict-Transport-Security")!, /^max-age=\d{8,}$/);
  assert.ok(headers.has("Referrer-Policy"));
  assert.ok(headers.has("Permissions-Policy"));
  assert.equal(config.poweredByHeader, false);
});

test("the image optimizer is limited to our own photos", () => {
  assert.deepEqual(config.images?.localPatterns, [
    { pathname: "/images/**", search: "" },
  ]);
  assert.equal(config.images?.remotePatterns, undefined);
});
