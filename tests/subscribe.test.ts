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
  process.env.GOOGLE_SHEETS_WEBHOOK_SECRET = "shared-value";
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

test("ordinary addresses are accepted and tidied", async (t) => {
  useSheet();
  const sent = stubFetch(t, () => Response.json({ ok: true }));
  const emails = [
    " Visitor@Example.com ",
    "first.last+news@mail.example.co.uk",
    "_name@example.org",
    "o'neil-smith@example.org",
    "1234@xn--bcher-kva.example",
  ];
  for (const email of emails) assert.equal((await post({ email })).status, 200);
  assert.deepEqual(
    sent.map(({ body }) => body.email),
    emails.map((email) => email.trim().toLowerCase()),
  );
});

test("anything that is not a plain email address gets 400 and is not saved", async (t) => {
  useSheet();
  const sent = stubFetch(t, () => Response.json({ ok: true }));
  const values = [
    "=1+1@example.com",
    "+1@example.com",
    "-1@example.com",
    "@example.com",
    "a,b@example.com",
    '"a"@example.com',
    "<a@example.com>",
    "a@example",
    "a@example..com",
    `${"a".repeat(250)}@example.com`,
    "",
    5,
    { a: 1 },
    ["a@example.com"],
    null,
  ];
  for (const email of values) {
    assert.equal((await post({ email })).status, 400, JSON.stringify(email));
  }
  for (const body of ["", "null", "[]", "5", "{"]) {
    assert.equal((await post(body)).status, 400, body);
  }
  assert.equal(sent.length, 0);
});

test("the list and source are not taken from the request", async (t) => {
  useSheet();
  useMailchimp();
  const sent = stubFetch(t, () => Response.json({ ok: true }));
  await post({ email: "visitor@example.com", list: "Other", source: "Other" });
  assert.deepEqual(sent[0].body, {
    secret: "shared-value",
    email: "visitor@example.com",
  });
  assert.deepEqual(sent[1].body.tags, ["PCI Launch"]);
  assert.equal(sent[1].body.status, "pending");
});

test("a body over 2 KB gets 413, with or without a declared length", async (t) => {
  useSheet();
  const sent = stubFetch(t, () => Response.json({ ok: true }));
  const large = JSON.stringify({ email: "a@example.com", pad: "x".repeat(2048) });
  assert.equal((await post(large)).status, 413);
  assert.equal((await post(large, { "Content-Length": "5000" })).status, 413);
  assert.equal(sent.length, 0);
});

test("one address gets 429 after 20 sign-ups, and others carry on", async (t) => {
  useSheet();
  stubFetch(t, () => Response.json({ ok: true }));
  const from = (ip: string, forwarded = "192.0.2.1") =>
    post(
      { email: "visitor@example.com" },
      { "CF-Connecting-IP": ip, "X-Forwarded-For": forwarded },
    );
  for (let i = 0; i < 20; i += 1) {
    assert.equal((await from("203.0.113.9")).status, 200);
  }
  const refused = await from("203.0.113.9", "198.51.100.77");
  assert.equal(refused.status, 429);
  assert.ok(Number(refused.headers.get("retry-after")) > 0);
  assert.equal((await from("203.0.113.10")).status, 200);
});

test("the sheet is not used without its secret, and the log names the setting", async (t) => {
  useSheet();
  delete process.env.GOOGLE_SHEETS_WEBHOOK_SECRET;
  const logs = captureLogs(t);
  const sent = stubFetch(t, () => Response.json({ ok: true }));
  assert.equal((await post({ email: "visitor@example.com" })).status, 503);
  assert.equal(sent.length, 0);
  assert.match(logs.join("\n"), /GOOGLE_SHEETS_WEBHOOK_SECRET is not set/);
});

test("a slow or broken service gives a plain 502", async (t) => {
  const logs = captureLogs(t);
  const limits = t.mock.method(AbortSignal, "timeout", () =>
    AbortSignal.abort(),
  );
  useSheet();
  useMailchimp();
  const sent = stubFetch(t, () => {
    throw new Error("internal detail");
  });
  const response = await post({ email: "visitor@example.com" });
  assert.equal(response.status, 502);
  assert.doesNotMatch(await response.text(), /internal detail/);
  assert.equal(limits.mock.callCount(), 2);
  assert.ok(sent.every(({ signal }) => signal?.aborted));
  assert.doesNotMatch(logs.join("\n"), /visitor/);
});

test("error text from the sheet is not passed on", async (t) => {
  useSheet();
  captureLogs(t);
  stubFetch(t, () => Response.json({ ok: false, error: "internal detail" }));
  const response = await post({ email: "visitor@example.com" });
  assert.equal(response.status, 502);
  assert.doesNotMatch(await response.text(), /internal detail/);
});
