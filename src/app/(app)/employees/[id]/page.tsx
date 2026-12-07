"use client";

import { useParams } from "next/navigation";
import { EmployeeProfile } from "@/components/ops/employee-360";

export default function Page() {
  const params = useParams<{ id: string }>();
  return <EmployeeProfile personId={params.id || ""} />;
}
