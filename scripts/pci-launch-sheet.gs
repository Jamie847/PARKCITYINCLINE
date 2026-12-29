/**
 * PCI Launch — paste this into the Google Sheet:
 * https://docs.google.com/spreadsheets/d/1okWQQgeDYmYguXmtYCsDjNHlI3gj-9K-9Jv-2BzD5GI/edit
 *
 * First: Project Settings → Script Properties → add GOOGLE_SHEETS_WEBHOOK_SECRET
 *   with a long random value. Put the same value in Render under the same name.
 * Deploy: Extensions → Apps Script → paste → Deploy → New deployment
 *   Type: Web app
 *   Execute as: Me
 *   Who has access: Anyone
 * Copy the Web app URL into Render as GOOGLE_SHEETS_WEBHOOK_URL.
 */
const SECRET_NAME = "GOOGLE_SHEETS_WEBHOOK_SECRET";
// Same pattern as src/app/api/subscribe/route.ts. The first character is never
// one that starts a formula.
const EMAIL = /^[a-z0-9_][a-z0-9._%+'&-]*@[a-z0-9-]+(\.[a-z0-9-]+)+$/;

function doPost(e) {
  let data;
  try {
    data = JSON.parse(e.postData.contents) || {};
  } catch {
    return json_({ ok: false, error: "Bad request" });
  }

  const secret = PropertiesService.getScriptProperties().getProperty(SECRET_NAME);
  if (!secret || data.secret !== secret) {
    return json_({ ok: false, error: "Not authorized" });
  }

  const lock = LockService.getScriptLock();
  lock.waitLock(10000);

  try {
    const email = String(data.email || "")
      .trim()
      .toLowerCase();
    if (email.length > 254 || !EMAIL.test(email)) {
      return json_({ ok: false, error: "Bad email" });
    }

    const sheet = getOrCreateSheet_();
    const existing = sheet
      .getRange(2, 2, Math.max(sheet.getLastRow() - 1, 1), 1)
      .getValues()
      .flat()
      .map(function (value) {
        return String(value).trim().toLowerCase();
      });

    if (existing.indexOf(email) !== -1) {
      return json_({ ok: true, already: true });
    }

    sheet.appendRow([
      new Date(),
      email,
      "PCI Launch",
      "parkcityincline.com",
    ]);

    return json_({ ok: true });
  } catch (error) {
    console.error(error);
    return json_({ ok: false, error: "Could not add that address" });
  } finally {
    lock.releaseLock();
  }
}

function getOrCreateSheet_() {
  const ss = SpreadsheetApp.getActive();
  let sheet = ss.getSheetByName("Signups");
  if (!sheet) {
    sheet = ss.insertSheet("Signups");
  }
  if (sheet.getLastRow() === 0) {
    sheet.appendRow(["Timestamp", "Email", "List", "Source"]);
    sheet.setFrozenRows(1);
    sheet.setColumnWidth(1, 180);
    sheet.setColumnWidth(2, 260);
    sheet.setColumnWidth(3, 140);
    sheet.setColumnWidth(4, 200);
  }
  // Email, List and Source are plain text, never formulas.
  sheet.getRange("B:D").setNumberFormat("@");
  return sheet;
}

function json_(payload) {
  return ContentService.createTextOutput(JSON.stringify(payload)).setMimeType(
    ContentService.MimeType.JSON,
  );
}
