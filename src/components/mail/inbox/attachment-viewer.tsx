"use client";

import { useEffect, useState } from "react";
import { ExternalLink, FileText, Paperclip, X } from "lucide-react";
import type { InboxFile } from "@/lib/mail/inboxTypes";

type Read =
  | { state: "loading" }
  | { state: "missing" | "unreadable" | "error" }
  | { state: "scanned" }
  | { state: "read"; type: string; pages: number | null; method: string; text: string; truncated: boolean };

const ext = (name: string) => (name.match(/\.([a-z0-9]+)$/i)?.[1] || "").toLowerCase();
const isImage = (name: string) => /^(png|jpe?g|gif|webp)$/.test(ext(name));
const isPdf = (name: string) => ext(name) === "pdf";

const openUrl = (f: InboxFile) => `/api/ingest-files?${new URLSearchParams({ digest: f.sha256, name: f.name })}`;

function kb(n: number) {
  return n >= 1_048_576 ? `${(n / 1_048_576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`;
}

/** The file chips under a mail: each one opens the viewer. */
export function AttachmentChips({ files }: { files: InboxFile[] }) {
  const [open, setOpen] = useState<InboxFile | null>(null);
  if (!files.length) return null;
  return (
    <>
      <div className="mt-3 flex flex-wrap gap-1.5">
        {files.map((f) => (
          <button
            key={`${f.sha256}:${f.name}`}
            type="button"
            onClick={() => setOpen(f)}
            title={f.stored ? "Open file" : f.reason}
            className="inline-flex items-center gap-1 rounded-md bg-zinc-50 px-2 py-1 text-xs text-zinc-700 ring-1 ring-zinc-200 hover:bg-white hover:ring-teal-400"
          >
            <Paperclip className="h-3 w-3" /> {f.name}
            {f.stored ? null : <span className="text-amber-700">· not stored</span>}
          </button>
        ))}
      </div>
      {open ? <AttachmentViewer file={open} onClose={() => setOpen(null)} /> : null}
    </>
  );
}

function AttachmentViewer({ file, onClose }: { file: InboxFile; onClose: () => void }) {
  const [read, setRead] = useState<Read>({ state: "loading" });

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  useEffect(() => {
    if (!file.stored) return;
    let alive = true;
    fetch(`/api/mail/attachment-text?${new URLSearchParams({ sha: file.sha256, name: file.name })}`, { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((b) => alive && setRead(b))
      .catch(() => alive && setRead({ state: "error" }));
    return () => {
      alive = false;
    };
  }, [file]);

  const url = openUrl(file);
  const previewable = file.stored && (isPdf(file.name) || isImage(file.name));

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-zinc-900/50 p-3" onClick={onClose} role="dialog" aria-label={file.name}>
      <div className="flex h-[90vh] w-full max-w-6xl flex-col overflow-hidden rounded-lg bg-white shadow-xl" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center gap-2 border-b border-zinc-200 px-4 py-2.5">
          <FileText className="h-4 w-4 shrink-0 text-zinc-400" />
          <span className="min-w-0 flex-1 truncate text-sm font-medium text-zinc-900">{file.name}</span>
          <span className="shrink-0 text-xs text-zinc-500">{kb(file.size)}</span>
          {file.stored ? (
            <a href={url} target="_blank" rel="noreferrer" className="inline-flex shrink-0 items-center gap-1 text-xs font-medium text-teal-700 hover:underline">
              Open in new tab <ExternalLink className="h-3 w-3" />
            </a>
          ) : null}
          <button type="button" onClick={onClose} aria-label="Close" className="rounded p-1 text-zinc-500 hover:bg-zinc-100">
            <X className="h-4 w-4" />
          </button>
        </div>

        {!file.stored ? (
          <div className="p-6 text-sm text-zinc-700">
            <p className="font-medium text-zinc-900">This file is not in cloud storage.</p>
            <p className="mt-1">{file.reason}. Mail synced from now on is uploaded in full; this one was synced before that.</p>
          </div>
        ) : (
          <div className="grid min-h-0 flex-1 md:grid-cols-[3fr_2fr]">
            <div className="min-h-0 border-b border-zinc-200 bg-zinc-100 md:border-b-0 md:border-r">
              {previewable && isPdf(file.name) ? (
                <iframe src={url} title={file.name} className="h-full w-full" />
              ) : previewable ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={url} alt={file.name} className="mx-auto h-full max-w-full object-contain" />
              ) : (
                <div className="flex h-full flex-col items-center justify-center gap-2 p-6 text-center text-sm text-zinc-600">
                  <p>No preview for .{ext(file.name) || "this"} files here.</p>
                  <a href={url} target="_blank" rel="noreferrer" className="font-medium text-teal-700 hover:underline">
                    Download it
                  </a>
                  <p className="text-xs text-zinc-500">What the agent read is on the right.</p>
                </div>
              )}
            </div>
            <div className="min-h-0 overflow-y-auto p-4">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-zinc-500">What the agent read</h3>
              <ReadPanel read={read} />
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

function ReadPanel({ read }: { read: Read }) {
  if (read.state === "loading") return <p className="mt-2 text-sm text-zinc-500">Reading the file…</p>;
  if (read.state === "scanned")
    return <p className="mt-2 text-sm text-zinc-600">This looks like a scan or photo with no text layer. It is read by OCR in the background; check again in a few minutes.</p>;
  if (read.state !== "read")
    return <p className="mt-2 text-sm text-zinc-600">The agent could not read text from this file{read.state === "missing" ? " (it is not in storage)" : ""}.</p>;
  return (
    <div className="mt-2">
      <p className="text-sm text-zinc-800">
        <span className="rounded bg-teal-50 px-1.5 py-0.5 text-xs font-semibold text-teal-800">{read.type}</span>
        {read.pages ? <span className="ml-2 text-xs text-zinc-500">{read.pages} page{read.pages > 1 ? "s" : ""}</span> : null}
      </p>
      <pre className="mt-3 whitespace-pre-wrap break-words font-sans text-[13px] leading-relaxed text-zinc-700">{read.text || "(no text)"}</pre>
      {read.truncated ? <p className="mt-2 text-xs text-zinc-500">Showing the start of the text.</p> : null}
    </div>
  );
}
