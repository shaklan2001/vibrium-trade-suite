/** Runnable check for PO Master query parsing. */
import { parsePoMasterQuery } from "../src/lib/trade/poMaster";

function assert(cond: unknown, msg: string) {
  if (!cond) throw new Error(msg);
}

const ok = parsePoMasterQuery(new URLSearchParams("sheet=headers&page=2&pageSize=50"));
assert(!("error" in ok) && ok.page === 2, "valid query");

const badSheet = parsePoMasterQuery(new URLSearchParams("sheet=secrets"));
assert("error" in badSheet, "unknown sheet rejected");

const badPo = parsePoMasterQuery(new URLSearchParams("poId=1"));
assert("error" in badPo, "bad poId rejected");

const badSize = parsePoMasterQuery(new URLSearchParams("pageSize=500"));
assert("error" in badSize, "pageSize cap");

console.log("check-po-master-query ok");
