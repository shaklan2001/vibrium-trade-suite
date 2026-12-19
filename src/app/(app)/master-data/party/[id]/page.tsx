"use client";

import { useParams } from "next/navigation";
import { MasterDataPartyDetail } from "@/components/ops/master-data-detail";

export default function MasterDataPartyPage() {
  const params = useParams<{ id: string }>();
  return <MasterDataPartyDetail partyId={params.id || ""} />;
}
