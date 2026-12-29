import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { runInNewContext } from "node:vm";

const source = readFileSync(
  new URL("../scripts/pci-launch-sheet.gs", import.meta.url),
  "utf8",
);

/** Runs the Apps Script file with small stand-ins for Google's services. */
function openSheet({ secret, emails = [] }: { secret?: string; emails?: string[] }) {
  const rows: unknown[][] = emails.length
    ? [["Timestamp", "Email", "List", "Source"], ...emails.map((e) => ["", e, "", ""])]
    : [];
  const formats: Record<string, string> = {};
  const sheet = {
    getLastRow: () => rows.length,
    // Copied, because arrays made in another context never compare equal.
    appendRow: (row: unknown[]) => rows.push([...row]),
    setFrozenRows() {},
    setColumnWidth() {},
    getRange: (range: string | number) => ({
      setNumberFormat: (format: string) => {
        formats[range] = format;
      },
      getValues: () => rows.slice(1).map((row) => [row[1]]),
    }),
  };
  const script: { doPost?: (event: unknown) => string } = {};
  Object.assign(script, {
    console: { error() {} },
    LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
    PropertiesService: {
      getScriptProperties: () => ({ getProperty: () => secret ?? null }),
    },
    SpreadsheetApp: { getActive: () => ({ getSheetByName: () => sheet }) },
    ContentService: {
      MimeType: { JSON: "json" },
      createTextOutput: (text: string) => ({ setMimeType: () => text }),
    },
  });
  runInNewContext(source, script);
  const send = (contents: unknown) =>
    JSON.parse(
      script.doPost!({
        postData: {
          contents: typeof contents === "string" ? contents : JSON.stringify(contents),
        },
      }),
    ) as { ok: boolean; already?: boolean; error?: string };
  return { rows, formats, send };
}

test("the script adds a row when the secret matches, and skips duplicates", () => {
  const { rows, formats, send } = openSheet({ secret: "s" });
  assert.deepEqual(send({ secret: "s", email: "A@example.com" }), { ok: true });
  assert.deepEqual(rows[1].slice(1), [
    "a@example.com",
    "PCI Launch",
    "parkcityincline.com",
  ]);
  assert.equal(send({ secret: "s", email: "a@example.com" }).already, true);
  assert.equal(rows.length, 2);
  assert.equal(formats["B:D"], "@");
});

test("the script refuses a missing or wrong secret", () => {
  for (const secret of [undefined, "", "s"]) {
    const { rows, send } = openSheet({ secret });
    for (const data of [{}, { secret: "x" }, { secret: "" }, { secret: null }]) {
      const reply = send({ ...data, email: "a@example.com" });
      assert.deepEqual(reply, { ok: false, error: "Not authorized" });
    }
    assert.equal(rows.length, 0);
  }
  const { send } = openSheet({ secret: "s" });
  assert.equal(send("null").ok, false);
  assert.equal(send("{").ok, false);
});

test("the script writes only a plain email and its own labels", () => {
  const { rows, send } = openSheet({ secret: "s", emails: ["old@example.com"] });
  for (const email of ["=1+1@example.com", "+1@example.com", "no-domain@", 5]) {
    assert.equal(send({ secret: "s", email }).ok, false);
  }
  send({ secret: "s", email: "a@example.com", list: "=1+1", source: "=1+1" });
  assert.equal(rows.length, 3);
  assert.deepEqual(rows[2].slice(1), [
    "a@example.com",
    "PCI Launch",
    "parkcityincline.com",
  ]);
});
