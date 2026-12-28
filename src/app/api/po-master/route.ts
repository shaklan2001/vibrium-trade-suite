import { NextResponse, type NextRequest } from "next/server";
import { jsonError, NO_STORE } from "@/lib/mail/api";
import { parsePoMasterQuery, poMasterDetail, queryPoMaster } from "@/lib/trade/poMaster";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/po-master
 *   ?sheet=headers&page=1&pageSize=50&q=&book=&status=
 *   ?sheet=headers&buyer=CUS-0001 (or vendor=VEN-…, trader=TRD-…)   one party's orders, open first
 *   ?poId=PO-0001   one order and its document chain
 * Signed-in users only (middleware).
 */
export async function GET(req: NextRequest) {
  const poId = req.nextUrl.searchParams.get("poId")?.trim() || "";
  const wantsDetail = req.nextUrl.searchParams.get("detail") === "1";
  try {
    if (wantsDetail) {
      const detail = await poMasterDetail(poId);
      if ("error" in detail) return jsonError(detail.error, detail.error === "PO not found." ? 404 : 400);
      return NextResponse.json(detail, { headers: NO_STORE });
    }
    const parsed = parsePoMasterQuery(req.nextUrl.searchParams);
    if ("error" in parsed) return jsonError(parsed.error, 400);
    return NextResponse.json(await queryPoMaster(parsed), { headers: NO_STORE });
  } catch (err) {
    const message = err instanceof Error ? err.message : "PO master could not be read.";
    const missing = message.includes("workbook is missing");
    return jsonError(missing ? message : "PO master could not be read.", missing ? 404 : 500);
  }
}
