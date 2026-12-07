"use client";

import { useParams } from "next/navigation";
import { PartyProfile } from "@/components/ops/party-360";

export default function Page() {
  const params = useParams<{ id: string }>();
  return <PartyProfile kind="vendor" partyId={params.id || ""} />;
}
