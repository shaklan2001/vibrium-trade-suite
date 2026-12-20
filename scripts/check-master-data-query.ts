/** Runnable check for master-data query parsing. */
import { parseMasterDataQuery } from "../src/lib/trade/masterData";

function assert(cond: unknown, msg: string) {
  if (!cond) throw new Error(msg);
}

const ok = parseMasterDataQuery(new URLSearchParams("sheet=products&page=2&pageSize=50"));
assert(!("error" in ok) && ok.page === 2, "valid query");

const badSheet = parseMasterDataQuery(new URLSearchParams("sheet=secrets"));
assert("error" in badSheet, "unknown sheet rejected");

const badStatus = parseMasterDataQuery(new URLSearchParams("status=gone"));
assert("error" in badStatus, "bad status rejected");

const badType = parseMasterDataQuery(new URLSearchParams("partyType=bank"));
assert("error" in badType, "bad partyType rejected");

const badSize = parseMasterDataQuery(new URLSearchParams("pageSize=500"));
assert("error" in badSize, "pageSize cap");

console.log("check-master-data-query ok");
