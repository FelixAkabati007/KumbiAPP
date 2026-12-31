"use client";

import {
  createContext,
  useContext,
  useEffect,
  useState,
  useCallback,
} from "react";
import {
  initializeIntegrationService,
  getSystemStatus,
  subscribeToSystemStatus,
  subscribeToSystemEvents,
  type SystemStatus,
  type IntegrationEvent,
} from "@/lib/integration-service";
import { usePathname } from "next/navigation";
import { useOptionalAuth } from "@/components/auth-provider";
import { isPublicUnauthenticatedPath } from "@/lib/public-routes";
import { rolePermissions, type UserRole } from "@/lib/roles";
import { useToast } from "@/hooks/use-toast";

interface IntegrationContextType {
  isInitialized: boolean;
  systemStatus: SystemStatus | null;
  events: IntegrationEvent[];
  initialize: (options?: { notifyOnFailure?: boolean }) => Promise<boolean>;
  refreshStatus: () => void;
}

const IntegrationContext = createContext<IntegrationContextType | undefined>(
  undefined,
);

export function IntegrationProvider({
  children,
}: {
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const auth = useOptionalAuth();
  const userId = auth?.user?.id ?? null;
  const userRole = auth?.user?.role as UserRole | undefined;
  const rolePerms = userRole ? rolePermissions[userRole] : undefined;
  const isHardwareRoute =
    pathname === "/pos" ||
    pathname === "/receipt" ||
    pathname === "/system" ||
    pathname === "/settings" ||
    pathname.startsWith("/orders");
  const isRefundRoute =
    pathname === "/refunds" ||
    pathname === "/pos" ||
    pathname === "/system";
  const enableRefunds = Boolean(rolePerms?.refunds) && isRefundRoute;
  const enableHardware =
    Boolean(rolePerms?.pos || rolePerms?.receipt || rolePerms?.system) && isHardwareRoute;
  const [isInitialized, setIsInitialized] = useState(false);
  const [systemStatus, setSystemStatus] = useState<SystemStatus | null>(null);
  const [events, setEvents] = useState<IntegrationEvent[]>([]);
  const { toast } = useToast();
  const isAuthPage = isPublicUnauthenticatedPath(pathname);

  const initialize = useCallback(
    async (options?: { notifyOnFailure?: boolean; enableRefunds?: boolean; enableHardware?: boolean }): Promise<boolean> => {
      try {
        const success = await initializeIntegrationService({
          enableRefunds: options?.enableRefunds ?? enableRefunds,
          enableHardware: options?.enableHardware ?? enableHardware,
        });
        setIsInitialized(success);

        if (!success && options?.notifyOnFailure) {
          toast({
            title: "Initialization Warning",
            description: "Some hardware services failed to initialize",
            variant: "destructive",
          });
        }

        return success;
      } catch (error) {
        console.error("Failed to initialize integration service:", error);
        if (options?.notifyOnFailure) {
          toast({
            title: "Initialization Error",
            description:
              error instanceof Error ? error.message : "Unknown error occurred",
            variant: "destructive",
          });
        }
        return false;
      }
    },
    [enableHardware, enableRefunds, toast]
  );

  const refreshStatus = () => {
    setSystemStatus(getSystemStatus());
  };

  useEffect(() => {
    if (typeof window === "undefined" || !userId || isAuthPage) return;

    // Background initialize on mount without disruptive global toast
    initialize({ notifyOnFailure: false, enableRefunds, enableHardware });

    // Subscribe to status changes
    const unsubscribeStatus = subscribeToSystemStatus((status) => {
      setSystemStatus(status);
    });

    // Subscribe to events
    const unsubscribeEvents = subscribeToSystemEvents((event) => {
      setEvents((prev) => [event, ...prev.slice(0, 99)]); // Keep last 100 events
    });

    // Get initial status
    setSystemStatus(getSystemStatus());

    return () => {
      unsubscribeStatus();
      unsubscribeEvents();
    };
  }, [enableHardware, enableRefunds, initialize, userId, isAuthPage]);

  const value: IntegrationContextType = {
    isInitialized,
    systemStatus,
    events,
    initialize,
    refreshStatus,
  };

  return (
    <IntegrationContext.Provider value={value}>
      {children}
    </IntegrationContext.Provider>
  );
}

export function useIntegration() {
  const context = useContext(IntegrationContext);
  if (context === undefined) {
    throw new Error(
      "useIntegration must be used within an IntegrationProvider",
    );
  }
  return context;
}
