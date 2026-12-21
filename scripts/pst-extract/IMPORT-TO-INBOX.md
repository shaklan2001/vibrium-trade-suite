# Importing older mail from Outlook (PST)

The mail server keeps only recent mail for most mailboxes: Outlook downloads each mail and removes it
from the server. The inbox sync can only read what is still on the server, so older mail has to come
from the Outlook data file on each person's PC. These steps fill the shared inbox for the full year.

## 1. Export from Outlook (on each person's PC)

1. Outlook → **File → Open & Export → Import/Export**.
2. **Export to a file → Outlook Data File (.pst)**.
3. Select the mailbox (the top folder) and tick **Include subfolders**, so Inbox, Sent Items and any
   filed folders are included. Junk, Deleted Items, Calendar and Contacts are skipped by the import anyway.
4. Optional: **Filter… → Advanced** to limit to mail received from 1 Jan of the year you need. A full
   export also works; the import keeps only the date range it needs.
5. Save as e.g. `OUTLOOK 2026 <name>.pst`, no password. Copy it to `docs/pst_files/` on the machine
   that runs the import.

## 2. Extract the PST

```bash
python3 -m venv scripts/pst-extract/.venv
scripts/pst-extract/.venv/bin/pip install -r scripts/pst-extract/requirements.txt
scripts/pst-extract/.venv/bin/python scripts/pst-extract/extract.py --file "docs/pst_files/OUTLOOK 2026 <name>.pst"
```

This writes `data/pst_extract/<slug>/messages.jsonl` and the attachment files. It resumes if stopped.

## 3. Check, then import

```bash
npx tsx --env-file=.env.local scripts/import-pst-to-inbox.ts --extract data/pst_extract/<slug> --mailbox <email> --dry-run
```

The dry run writes nothing. It prints the date range, how many mails would be imported by month, and
received vs sent. Then run the same command without `--dry-run`.

- **Date range:** from 1 Jan of the year a year ago, up to the oldest mail already synced for that
  mailbox. The import fills the gap and never duplicates synced mail. Override with `--since` / `--until`.
- **Same as synced mail:** classification, threading into deals, every attachment uploaded to S3,
  document text. Deals that get mail are queued for the agents on the next cycle (`--no-deal-jobs` to skip).
- **Re-runs are safe:** each mail has a fixed id; mail already imported is skipped.
- The `--mailbox` must already be connected on Email connections.
