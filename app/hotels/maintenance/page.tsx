"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { useAuth } from "@/components/auth-provider";
import { RoleGuard } from "@/components/role-guard";
import { OperationsWorkspace } from "@/components/operations/operations-workspace";
import { hasPermission, type UserRole } from "@/lib/roles";

function MaintenancePortalRouter() {
  const { user } = useAuth();
  const router = useRouter();
  const canUseOperationsWorkbench = Boolean(
    user && hasPermission(user.role as UserRole, "operations"),
  );

  useEffect(() => {
    if (user && !canUseOperationsWorkbench) {
      router.replace("/hotels/housekeeping?tab=maintenance");
    }
  }, [user, canUseOperationsWorkbench, router]);

  if (!canUseOperationsWorkbench) {
    return null;
  }

  return <OperationsWorkspace />;
}

export default function HotelsMaintenancePage() {
  return (
    <RoleGuard section="maintenance">
      <MaintenancePortalRouter />
    </RoleGuard>
  );
}
