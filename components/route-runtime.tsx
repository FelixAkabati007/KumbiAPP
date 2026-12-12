"use client";

import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { useOptionalAuth } from "@/components/auth-provider";
import { InstallAppPrompt } from "@/components/install-app-prompt";
import { RealtimeProvider } from "@/components/realtime-provider";
import { SystemSyncListener } from "@/components/system-sync-listener";
import { GlobalNotificationSync } from "@/components/global-notification-sync";
import { isPublicUnauthenticatedPath } from "@/lib/public-routes";

export function RouteRuntime({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const auth = useOptionalAuth();
  const lightweight = !auth?.user || isPublicUnauthenticatedPath(pathname);

  if (lightweight) {
    return <RealtimeProvider>{children}</RealtimeProvider>;
  }

  return (
    <RealtimeProvider>
      <SystemSyncListener />
      <GlobalNotificationSync />
      <div className="workspace-surface">{children}</div>
      <InstallAppPrompt />
    </RealtimeProvider>
  );
}
