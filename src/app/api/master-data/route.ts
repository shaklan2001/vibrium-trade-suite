import { NextResponse, type NextRequest } from "next/server";
import { jsonError, NO_STORE } from "@/lib/mail/api";
import {
  masterDataPartyDetail,
  masterDataSkuDetail,
  parseMasterDataQuery,
  queryMasterData,
} from "@/lib/trade/masterData";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/master-data
 *   ?sheet=products&page=1&pageSize=50&q=&status=&partyType=
 *   ?detail=1&skuId=SKU-0001
 *   ?detail=1&partyId=PAR-0001
 * Signed-in users only (middleware).
 */
export async function GET(req: NextRequest) {
  const wantsDetail = req.nextUrl.searchParams.get("detail") === "1";
  try {
    if (wantsDetail) {
      const skuId = req.nextUrl.searchParams.get("skuId")?.trim() || "";
      const partyId = req.nextUrl.searchParams.get("partyId")?.trim() || "";
      if (skuId && partyId) return jsonError("Pass skuId or partyId, not both.", 400);
      if (skuId) {
        const detail = await masterDataSkuDetail(skuId);
        if ("error" in detail) return jsonError(String(detail.error), detail.error === "SKU not found." ? 404 : 400);
        return NextResponse.json(detail, { headers: NO_STORE });
      }
      if (partyId) {
        const detail = await masterDataPartyDetail(partyId);
        if ("error" in detail) return jsonError(String(detail.error), detail.error === "Party not found." ? 404 : 400);
        return NextResponse.json(detail, { headers: NO_STORE });
      }
      return jsonError("detail=1 needs skuId or partyId.", 400);
    }
    const parsed = parseMasterDataQuery(req.nextUrl.searchParams);
    if ("error" in parsed) return jsonError(parsed.error, 400);
    return NextResponse.json(await queryMasterData(parsed), { headers: NO_STORE });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Master data could not be read.";
    const missing = message.includes("workbook is missing");
    const blocked = message.includes("path is not allowed");
    return jsonError(missing || blocked ? message : "Master data could not be read.", missing ? 404 : blocked ? 400 : 500);
  }
}
