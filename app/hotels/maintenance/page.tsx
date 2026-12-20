"use client";

import { RoleGuard } from "@/components/role-guard";
import { OperationsWorkspace } from "@/components/operations/operations-workspace";

export default function HotelsMaintenancePage() {
  return (
    <RoleGuard section="maintenance">
      <OperationsWorkspace />
    </RoleGuard>
  );
}
