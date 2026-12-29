import assert from "node:assert/strict";
import { test } from "node:test";
import { createRateLimiter } from "@/lib/rate-limit";
import { clientAddress } from "@/lib/request";

const HOUR = 60 * 60 * 1000;

test("the visitor's address comes from the header the edge writes", () => {
  const from = (headers: Record<string, string>) =>
    clientAddress(new Headers(headers));
  assert.equal(from({ "CF-Connecting-IP": "203.0.113.9" }), "203.0.113.9");
  assert.equal(from({ "CF-Connecting-IP": "::ffff:203.0.113.9" }), "203.0.113.9");
  assert.equal(from({ "X-Forwarded-For": "203.0.113.9" }), null);
  assert.equal(from({ "CF-Connecting-IP": "not an address" }), null);
  assert.equal(from({}), null);
});

test("one IPv6 network counts as one visitor", () => {
  const from = (ip: string) =>
    clientAddress(new Headers({ "CF-Connecting-IP": ip }));
  assert.equal(from("2001:db8:12:34:aaaa::1"), "2001:db8:12:34::/64");
  assert.equal(from("2001:0db8:0012:0034:ffff:1:2:3"), "2001:db8:12:34::/64");
  assert.equal(from("2001:db8::1"), "2001:db8:0:0::/64");
  assert.notEqual(from("2001:db8:12:35::1"), from("2001:db8:12:34::1"));
});

test("the allowance comes back after the window", (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 0 });
  const check = createRateLimiter({ perAddress: 1, overall: 10, windowMs: HOUR });
  assert.equal(check("a"), 0);
  t.mock.timers.tick(HOUR / 2);
  assert.equal(check("a"), 1800);
  t.mock.timers.tick(HOUR / 2);
  assert.equal(check("a"), 0);
});

test("refused requests do not use up the overall limit", () => {
  const check = createRateLimiter({ perAddress: 1, overall: 2, windowMs: HOUR });
  for (let i = 0; i < 10; i += 1) check("a");
  assert.equal(check("b"), 0);
});

test("the overall limit covers known and unknown addresses", (t) => {
  const warn = t.mock.method(console, "warn", () => {});
  const check = createRateLimiter({ perAddress: 1, overall: 4, windowMs: HOUR });
  assert.equal(check(null), 0);
  assert.equal(check(null), 0);
  assert.equal(check("a"), 0);
  assert.equal(check("b"), 0);
  assert.ok(check("c") > 0);
  assert.ok(check(null) > 0);
  assert.equal(warn.mock.callCount(), 1);
});

test("memory is bounded and the least recent address is dropped first", () => {
  const check = createRateLimiter({
    perAddress: 2,
    overall: 100,
    windowMs: HOUR,
    maxAddresses: 2,
  });
  check("a");
  check("b");
  check("a");
  check("c");
  assert.ok(check("a") > 0, "a is recent, so it is still counted");
});
