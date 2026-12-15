import { NextResponse } from "next/server";
import { checkRateLimit } from "@/lib/rate-limit";
import { jsonError, NO_STORE } from "@/lib/mail/api";
import { ensureDocText, getDocText, objectExists } from "@/lib/mail/docStore";
import { DOC_TYPE_LABELS } from "@/lib/mail/docText";
import { safeFilename } from "@/lib/mail/parse";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

const PREFIX = (process.env.AWS_S3_PREFIX || "trade/pst-ingest").replace(/^\/+|\/+$/g, "");
const SHOW_CHARS = 8000;

/**
 * GET /api/mail/attachment-text?sha=<sha256>&name=<file name>
 * What the agent read from one stored attachment: its type and text. Read from the cache, or
 * extracted now (and cached) when the file was stored but never read. Scans come from OCR.
 */
export async function GET(req: Request) {
  const limited = checkRateLimit(req, "mail-attachment-text", 60, 60_000);
  if (limited) return limited;
  const sp = new URL(req.url).searchParams;
  const sha256 = (sp.get("sha") || "").toLowerCase();
  const name = (sp.get("name") || "").slice(0, 300);
  if (!/^[a-f0-9]{64}$/.test(sha256) || !name) return jsonError("sha and name are required", 400);
  try {
    let doc = await getDocText(sha256);
    if (!doc) {
      const s3_key = `${PREFIX}/${sha256}/${safeFilename(name)}`;
      if (!(await objectExists(s3_key))) return NextResponse.json({ state: "missing" }, { headers: NO_STORE });
      doc = await ensureDocText({ name, sha256, s3_key, size: 0 });
    }
    if (!doc) return NextResponse.json({ state: "unreadable" }, { headers: NO_STORE });
    return NextResponse.json(
      {
        state: doc.status === "ok" ? "read" : doc.status === "empty" ? "scanned" : "unreadable",
        type: DOC_TYPE_LABELS[doc.docType],
        pages: doc.pages,
        method: doc.method,
        text: doc.text.slice(0, SHOW_CHARS),
        truncated: doc.truncated || doc.text.length > SHOW_CHARS,
      },
      { headers: NO_STORE },
    );
  } catch (err) {
    console.error("[mail/attachment-text] failed", err);
    return jsonError(err, 502);
  }
}
