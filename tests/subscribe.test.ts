import assert from "node:assert/strict";
import { beforeEach, test, type TestContext } from "node:test";

type Route = typeof import("@/app/api/subscribe/route");

const SETTINGS = [
  "GOOGLE_SHEETS_WEBHOOK_URL",
  "GOOGLE_SHEETS_WEBHOOK_SECRET",
  "MAILCHIMP_API_KEY",
  "MAILCHIMP_AUDIENCE_ID",
  "MAILCHIMP_SERVER_PREFIX",
];

let route: Route;
let copies = 0;

beforeEach(async () => {
  for (const name of SETTINGS) delete process.env[name];
  // A fresh copy each time, so that counters do not carry over between tests.
  copies += 1;
  route = await import(`../src/app/api/subscribe/route.ts?copy=${copies}`);
});

function post(body: unknown, headers: Record<string, string> = {}) {
  return route.POST(
    new Request("http://localhost/api/subscribe", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...headers },
      body: typeof body === "string" ? body : JSON.stringify(body),
    }),
  );
}

function captureLogs(t: TestContext) {
  const lines: string[] = [];
  for (const level of ["log", "info", "warn", "error"] as const) {
    t.mock.method(console, level, (...args: unknown[]) => {
      lines.push(args.map(String).join(" "));
    });
  }
  return lines;
}

test("without a list to save to, the visitor is told and the address is not logged", async (t) => {
  const logs = captureLogs(t);
  const response = await post({ email: "visitor@example.com" });
  assert.equal(response.status, 503);
  const data = await response.json();
  assert.equal(data.ok, false);
  assert.match(data.error, /hello@parkcityincline\.com/);
  assert.equal(logs.length, 1);
  assert.doesNotMatch(logs.join("\n"), /visitor|example\.com/);
});
