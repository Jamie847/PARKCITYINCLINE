import { NextResponse } from "next/server";
import { createRateLimiter } from "@/lib/rate-limit";
import { clientAddress, readJson } from "@/lib/request";
import { site } from "@/lib/site";

// Starts with a letter, digit or underscore, so a spreadsheet never reads the
// value as a formula. scripts/pci-launch-sheet.gs uses the same pattern.
const EMAIL = /^[a-z0-9_][a-z0-9._%+'&-]*@[a-z0-9-]+(\.[a-z0-9-]+)+$/;
const MAX_EMAIL_LENGTH = 254;
const MAX_BODY_BYTES = 2048;
const LIST = "PCI Launch";
// Google Apps Script can take several seconds to wake up.
const TIMEOUT_MS = 10_000;

// Room for a meeting where many people sign up on the same Wi-Fi.
const checkRate = createRateLimiter({
  perAddress: 20,
  overall: 500,
  windowMs: 60 * 60 * 1000,
});

type Result = { stored: boolean; error?: string };

export async function POST(request: Request) {
  const { tooLarge, data } = await readJson(request, MAX_BODY_BYTES);
  if (tooLarge) return refuse("That request is too large.", 413);

  const value = (data as { email?: unknown } | null)?.email;
  const email = typeof value === "string" ? value.trim().toLowerCase() : "";
  if (email.length > MAX_EMAIL_LENGTH || !EMAIL.test(email)) {
    return refuse("Please enter a real email.", 400);
  }

  const wait = checkRate(clientAddress(request.headers));
  if (wait > 0) {
    return refuse(
      `Too many sign-ups right now. Try again later, or write ${site.contactEmail}.`,
      429,
      { "Retry-After": String(wait) },
    );
  }

  const sheet = await writeToSheet(email);
  const mailchimp = await writeToMailchimp(email);

  if (sheet.stored || mailchimp.stored) {
    // Same answer for new and known addresses: who is on the list is private.
    return NextResponse.json({ ok: true, stored: true });
  }

  const error = sheet.error || mailchimp.error;
  if (error) return refuse(error, 502);

  console.warn(
    "[subscribe] No Google Sheet webhook or Mailchimp keys. The address was not stored.",
  );
  return refuse(
    `The list is not connected yet, so this address was not stored. Write ${site.contactEmail} if you want to be counted now.`,
    503,
  );
}

function refuse(error: string, status: number, headers?: HeadersInit) {
  return NextResponse.json({ ok: false, error }, { status, headers });
}

async function writeToSheet(email: string): Promise<Result> {
  const url = process.env.GOOGLE_SHEETS_WEBHOOK_URL;
  if (!url) return { stored: false };

  const secret = process.env.GOOGLE_SHEETS_WEBHOOK_SECRET;
  if (!secret) {
    console.error(
      "[subscribe] GOOGLE_SHEETS_WEBHOOK_SECRET is not set, so the signup sheet is not used.",
    );
    return { stored: false };
  }

  try {
    const response = await fetch(url, {
      method: "POST",
      redirect: "follow",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ secret, email }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const payload = (await response.json().catch(() => null)) as {
      ok?: boolean;
      error?: string;
    } | null;

    if (!response.ok || !payload?.ok) {
      console.error(
        payload?.error === "Not authorized"
          ? "[subscribe] The signup sheet refused GOOGLE_SHEETS_WEBHOOK_SECRET. It must match the script property."
          : `[subscribe] The signup sheet failed with status ${response.status}.`,
      );
      return {
        stored: false,
        error: "The signup sheet could not add that address.",
      };
    }

    return { stored: true };
  } catch {
    console.error("[subscribe] The signup sheet did not respond.");
    return { stored: false, error: "The signup sheet did not respond." };
  }
}

async function writeToMailchimp(email: string): Promise<Result> {
  const apiKey = process.env.MAILCHIMP_API_KEY;
  const audienceId = process.env.MAILCHIMP_AUDIENCE_ID;
  const server = process.env.MAILCHIMP_SERVER_PREFIX;
  if (!apiKey || !audienceId || !server) return { stored: false };

  try {
    const response = await fetch(
      `https://${server}.api.mailchimp.com/3.0/lists/${audienceId}/members`,
      {
        method: "POST",
        headers: {
          Authorization: `Basic ${Buffer.from(`any:${apiKey}`).toString("base64")}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          email_address: email,
          // Mailchimp asks the owner of the address to confirm first.
          status: "pending",
          tags: [LIST],
        }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      },
    );

    if (!response.ok) {
      const payload = (await response.json().catch(() => null)) as {
        title?: string;
      } | null;
      if (payload?.title === "Member Exists") return { stored: true };
      console.error(`[subscribe] Mailchimp failed with status ${response.status}.`);
      return { stored: false, error: "Mailchimp could not add that address." };
    }

    return { stored: true };
  } catch {
    console.error("[subscribe] Mailchimp did not respond.");
    return { stored: false, error: "Mailchimp did not respond." };
  }
}
