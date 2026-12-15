"use client";

import { useEffect, useState } from "react";
import { Paperclip, Sparkles, X } from "lucide-react";
import type { InboxFile } from "@/lib/mail/inboxTypes";

type Read =
  | { state: "loading" }
  | { state: "missing" | "unreadable" | "error" }
  | { state: "scanned" }
  | { state: "read"; type: string; pages: number | null; method: string; text: string; truncated: boolean };

const openUrl = (f: InboxFile) => `/api/ingest-files?${new URLSearchParams({ digest: f.sha256, name: f.name })}`;

function kb(n: number) {
  return n >= 1_048_576 ? `${(n / 1_048_576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`;
}

/**
 * The file chips under a mail. The name opens the file in a new tab (nothing else on the page);
 * the sparkle button opens a modal with what the agent read from it.
 */
export function AttachmentChips({ files }: { files: InboxFile[] }) {
  const [open, setOpen] = useState<InboxFile | null>(null);
  if (!files.length) return null;
  return (
    <>
      <div className="mt-3 flex flex-wrap gap-1.5">
        {files.map((f) => (
          <span
            key={`${f.sha256}:${f.name}`}
            className="inline-flex items-center overflow-hidden rounded-md bg-zinc-50 text-xs text-zinc-700 ring-1 ring-zinc-200"
          >
            {f.stored ? (
              <a
                href={openUrl(f)}
                target="_blank"
                rel="noreferrer"
                title="Open in a new tab"
                className="inline-flex items-center gap-1 px-2 py-1 hover:bg-white hover:text-teal-800"
              >
                <Paperclip className="h-3 w-3" /> {f.name}
                <span className="text-zinc-400">{kb(f.size)}</span>
              </a>
            ) : (
              <span className="inline-flex items-center gap-1 px-2 py-1 text-zinc-500" title={f.reason}>
                <Paperclip className="h-3 w-3" /> {f.name}
                <span className="text-amber-700">· not stored</span>
              </span>
            )}
            {f.stored ? (
              <button
                type="button"
                onClick={() => setOpen(f)}
                title="What the agent read"
                aria-label={`What the agent read from ${f.name}`}
                className="inline-flex items-center gap-1 border-l border-zinc-200 px-2 py-1 text-teal-700 hover:bg-white"
              >
                <Sparkles className="h-3 w-3" /> What the agent read
              </button>
            ) : null}
          </span>
        ))}
      </div>
      {open ? <ReadModal file={open} onClose={() => setOpen(null)} /> : null}
    </>
  );
}

function ReadModal({ file, onClose }: { file: InboxFile; onClose: () => void }) {
  const [read, setRead] = useState<Read>({ state: "loading" });

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  useEffect(() => {
    let alive = true;
    fetch(`/api/mail/attachment-text?${new URLSearchParams({ sha: file.sha256, name: file.name })}`, { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((b) => alive && setRead(b))
      .catch(() => alive && setRead({ state: "error" }));
    return () => {
      alive = false;
    };
  }, [file]);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-zinc-900/50 p-4" onClick={onClose} role="dialog" aria-label={`What the agent read from ${file.name}`}>
      <div className="flex max-h-[85vh] w-full max-w-2xl flex-col overflow-hidden rounded-lg bg-white shadow-xl" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center gap-2 border-b border-zinc-200 px-4 py-3">
          <Sparkles className="h-4 w-4 shrink-0 text-teal-600" />
          <div className="min-w-0 flex-1">
            <div className="text-sm font-semibold text-zinc-900">What the agent read</div>
            <div className="truncate text-xs text-zinc-500">{file.name}</div>
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="rounded p-1 text-zinc-500 hover:bg-zinc-100">
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="min-h-0 overflow-y-auto p-4">
          <ReadPanel read={read} />
        </div>
      </div>
    </div>
  );
}

function ReadPanel({ read }: { read: Read }) {
  if (read.state === "loading") return <p className="text-sm text-zinc-500">Reading the file…</p>;
  if (read.state === "scanned")
    return <p className="text-sm text-zinc-600">This looks like a scan or photo with no text layer. It is read by OCR in the background; check again in a few minutes.</p>;
  if (read.state !== "read")
    return <p className="text-sm text-zinc-600">The agent could not read text from this file{read.state === "missing" ? " (it is not in storage)" : ""}.</p>;
  return (
    <div>
      <p className="text-sm text-zinc-800">
        <span className="rounded bg-teal-50 px-1.5 py-0.5 text-xs font-semibold text-teal-800">{read.type}</span>
        {read.pages ? <span className="ml-2 text-xs text-zinc-500">{read.pages} page{read.pages > 1 ? "s" : ""}</span> : null}
      </p>
      <pre className="mt-3 whitespace-pre-wrap break-words font-sans text-[13px] leading-relaxed text-zinc-700">{read.text || "(no text)"}</pre>
      {read.truncated ? <p className="mt-2 text-xs text-zinc-500">Showing the start of the text.</p> : null}
    </div>
  );
}
