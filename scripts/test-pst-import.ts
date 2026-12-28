import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { parseRawMail } from "../src/lib/mail/parse";
import { pstRefId, rowToEml, skipFolder, type PstRow } from "../src/lib/mail/pstImport";
import { folderForRef } from "../src/lib/mail/thread";

async function main() {
  const dir = await mkdtemp(path.join(os.tmpdir(), "pst-test-"));
  await mkdir(path.join(dir, "attachments", "ab", "cd"), { recursive: true });
  const pdf = Buffer.from("%PDF-1.4\n% test file\n");
  await writeFile(path.join(dir, "attachments", "ab", "cd", "abcd.pdf"), pdf);

  const row: PstRow = {
    id: "box:123",
    folder: "Top of Outlook data file/Inbox",
    subject: "RE: PO 14990 - shipment",
    sender_name: "Buyer One",
    sender_email: "buyer@example.com",
    display_to: "Team <team@snspl.in>",
    date: "2026-03-14T10:20:00+00:00",
    message_id: "<abc123@example.com>",
    in_reply_to: "<parent1@snspl.in>",
    references: "<root0@snspl.in> <parent1@snspl.in>",
    from: [{ name: "Buyer One", email: "buyer@example.com" }],
    to: [{ name: "Team", email: "team@snspl.in" }],
    cc: [],
    body_text: "Please share the B/L draft.",
    attachments: [
      { name: "Invoice 14990.pdf", path: "ab/cd/abcd.pdf", content_type: "application/pdf" },
      { name: "missing.pdf", path: "zz/zz/none.pdf" },
      { name: "evil", path: "../../etc/passwd" },
      { name: "skipped.zip", skipped: true },
    ],
  };
  const mail = await parseRawMail(await rowToEml(row, dir));
  assert.equal(mail.subject, "RE: PO 14990 - shipment");
  assert.equal(mail.from_email, "buyer@example.com");
  assert.match(mail.to_text, /team@snspl\.in/);
  assert.equal(new Date(mail.sent_at!).toISOString(), "2026-03-14T10:20:00.000Z");
  // Same form as synced mail (the parser drops the angle brackets).
  assert.equal(mail.internet_message_id, "abc123@example.com");
  assert.equal(mail.in_reply_to, "parent1@snspl.in");
  assert.deepEqual(mail.references, ["root0@snspl.in", "parent1@snspl.in"]);
  assert.match(mail.body_text, /B\/L draft/);
  assert.equal(mail.attachments.length, 1, "only the file that exists inside attachments/");
  assert.equal(mail.attachments[0]!.meta.name, "Invoice 14990.pdf");
  assert.ok(mail.attachments[0]!.content.equals(pdf));

  // Outlook keeps only display names sometimes
  const bare = await parseRawMail(await rowToEml({ ...row, from: [], to: [], display_to: "A <a@x.com>; b@y.com", attachments: [] }, dir));
  assert.equal(bare.from_email, "buyer@example.com");
  assert.match(bare.to_text, /a@x\.com/);
  assert.match(bare.to_text, /b@y\.com/);

  // ids and folders
  assert.equal(pstRefId(row), pstRefId({ ...row, folder: "Other/Inbox" }));
  assert.equal(folderForRef(pstRefId(row)), "inbox");
  assert.equal(folderForRef(pstRefId({ ...row, folder: "Top of Outlook data file/Sent Items" })), "sent");
  assert.equal(folderForRef(pstRefId({ ...row, folder: "Top/Inbox/ACME - Bowls" })), "inbox");
  assert.equal(skipFolder("Top/Deleted Items"), true);
  assert.equal(skipFolder("Top/Junk Email"), true);
  assert.equal(skipFolder("Top/Calendar"), true);
  assert.equal(skipFolder("Top/Inbox"), false);
  console.log("pst import: 21 checks pass");
}
main().catch((e) => { console.error(e); process.exit(1); });
