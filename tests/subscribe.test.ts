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

const SHEET = "https://sheet.example/exec";

function useSheet() {
  process.env.GOOGLE_SHEETS_WEBHOOK_URL = SHEET;
}

function useMailchimp() {
  process.env.MAILCHIMP_API_KEY = "test";
  process.env.MAILCHIMP_AUDIENCE_ID = "audience";
  process.env.MAILCHIMP_SERVER_PREFIX = "us0";
}

type Sent = { url: string; body: Record<string, unknown>; signal?: AbortSignal | null };

function stubFetch(t: TestContext, reply: () => Response | Promise<Response>) {
  const sent: Sent[] = [];
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    sent.push({ url, body: JSON.parse(String(init.body)), signal: init.signal });
    return reply();
  });
  return sent;
}

test("a new and a known address get the same answer", async (t) => {
  useSheet();
  const answers: string[] = [];
  let reply = {};
  stubFetch(t, () => Response.json(reply));
  for (reply of [{ ok: true }, { ok: true, already: true }]) {
    const response = await post({ email: "visitor@example.com" });
    answers.push(`${response.status} ${await response.text()}`);
  }
  assert.equal(answers[0], '200 {"ok":true,"stored":true}');
  assert.equal(answers[1], answers[0]);
});

test("a member Mailchimp already has gets the same answer", async (t) => {
  useMailchimp();
  stubFetch(t, () => Response.json({ title: "Member Exists" }, { status: 400 }));
  const response = await post({ email: "visitor@example.com" });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { ok: true, stored: true });
});
