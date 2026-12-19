"use client";

import { useParams } from "next/navigation";
import { PoMasterDetail } from "@/components/ops/po-master-detail";

export default function PoMasterDetailPage() {
  const params = useParams<{ id: string }>();
  return <PoMasterDetail poId={params.id || ""} />;
}
