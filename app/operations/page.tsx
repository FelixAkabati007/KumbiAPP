"use client";

import { RoleGuard } from "@/components/role-guard";
import { OperationsWorkspace } from "@/components/operations/operations-workspace";

export default function OperationsPage() {
  return (
    <RoleGuard section="operations">
      <OperationsWorkspace />
    </RoleGuard>
  );
}
