"use client";

import { useParams } from "next/navigation";
import { MasterDataSkuDetail } from "@/components/ops/master-data-detail";

export default function MasterDataSkuPage() {
  const params = useParams<{ id: string }>();
  return <MasterDataSkuDetail skuId={params.id || ""} />;
}
