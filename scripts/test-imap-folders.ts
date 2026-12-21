import assert from "node:assert/strict";
import { imapFolders } from "../src/lib/mail/providers/imap";
import { folderForRef } from "../src/lib/mail/thread";
import { isDead } from "../src/lib/mail/viewWindow";

// A typical folder list (cPanel / Dovecot style)
const boxes = [
  { path: "INBOX", specialUse: "\\Inbox" },
  { path: "INBOX.Sent", specialUse: "\\Sent" },
  { path: "INBOX.Drafts", specialUse: "\\Drafts" },
  { path: "INBOX.Archive", specialUse: "\\Archive" },
  { path: "INBOX.spam", specialUse: "\\Junk" },
  { path: "INBOX.Trash", specialUse: "\\Trash" },
  { path: "INBOX.inbox" },
  { path: "INBOX.SUPPLIER - ITEM" },
  { path: "Parent", flags: new Set(["\\Noselect"]) },
];
assert.deepEqual(imapFolders(boxes), ["INBOX", "INBOX.Sent", "INBOX.Archive", "INBOX.SUPPLIER - ITEM", "INBOX.inbox"]);
assert.deepEqual(imapFolders([{ path: "INBOX" }]), ["INBOX"]);

const ref = (p: string) => `imap:${encodeURIComponent(p)}:1:5`;
assert.equal(folderForRef(ref("INBOX")), "inbox");
assert.equal(folderForRef(ref("INBOX.Sent")), "sent");
assert.equal(folderForRef(ref("Sent Items")), "sent");
assert.equal(folderForRef(ref("INBOX.Archive")), "inbox");
assert.equal(folderForRef(ref("INBOX.SUPPLIER - ITEM")), "inbox");

// Dead cutoff is now a year
const now = Date.parse("2026-12-22T00:00:00Z");
assert.equal(isDead(new Date(now - 200 * 864e5), now), false);
assert.equal(isDead(new Date(now - 370 * 864e5), now), true);
console.log("imap folders / dead cutoff: 10 checks pass");
