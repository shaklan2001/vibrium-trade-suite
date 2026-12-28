"use client";

import { useEffect } from "react";
import { PageHeader } from "@/components/layout/app-shell";
import { ListSkeleton } from "@/components/ui/loading-block";
import { BuyerFishbone } from "@/components/ops/buyer-fishbone";
import { useTradeStore } from "@/lib/trade/store";
import { useVisibleDeals } from "@/lib/trade/useVisibleDeals";
import { hydrateMailboxBook } from "@/lib/trade/mailboxHydrate";

export default function OrdersByBuyerPage() {
  const deals = useVisibleDeals();
  const mailboxStatus = useTradeStore((s) => s.mailboxBookStatus);

  useEffect(() => {
    if (mailboxStatus === "idle") void hydrateMailboxBook();
  }, [mailboxStatus]);

  const loading = (mailboxStatus === "idle" || mailboxStatus === "loading") && deals.length === 0;

  return (
    <div>
      <PageHeader
        title="Orders by buyer"
        description="Each buyer groups its orders. Open an order to see its next step, who does it and by when, then its timeline, items, value and margin. Ask Copilot to add anything the mail is missing."
      />
      {loading ? <ListSkeleton rows={8} /> : <BuyerFishbone deals={deals} />}
    </div>
  );
}
