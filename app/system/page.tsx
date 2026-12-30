"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  ArrowLeft,
  Activity,
  Settings,
  Monitor,
  HardDrive,
  Database,
  Shield,
  RefreshCw,
} from "lucide-react";
import { SystemDashboard } from "@/components/system-dashboard";
import {
  AdminAuditLogsPanel,
  AdminDiagnosticsPanel,
  AdminSystemEventsPanel,
} from "@/components/system/admin-observability-panels";
import { useIntegration } from "@/components/integration-provider";
import { useToast } from "@/hooks/use-toast";
import { LogoDisplay } from "@/components/logo-display";
import { RoleGuard } from "@/components/role-guard";

function SystemContent() {
  const { isInitialized, systemStatus, initialize, refreshStatus } =
    useIntegration();
  const { toast } = useToast();
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [dbHealthy, setDbHealthy] = useState<boolean | null>(null);
  const [connectedServicesCount, setConnectedServicesCount] = useState<number | null>(null);

  const loadKpiHealth = useCallback(async () => {
    try {
      const [metricsRes, hwRes] = await Promise.all([
        fetch("/api/metrics", { cache: "no-store" })
          .then((r) => (r.ok ? r.json() : null))
          .catch(() => null),
        fetch("/api/hardware/status", { cache: "no-store" })
          .then((r) => (r.ok ? r.json() : null))
          .catch(() => null),
      ]);
      const dbOk = Boolean(metricsRes?.dbHealthy);
      setDbHealthy(metricsRes ? dbOk : null);

      let services = dbOk ? 1 : 0;
      if (hwRes?.barcodeScanner?.status === "ready") services += 1;
      if (hwRes?.cashDrawer?.status === "ready") services += 1;
      if (hwRes?.printer?.status === "online") services += 1;
      setConnectedServicesCount(services);
    } catch {
      // ignore transient probe errors
    }
  }, []);

  useEffect(() => {
    void loadKpiHealth();
  }, [loadKpiHealth]);

  const handleRefresh = async () => {
    setIsRefreshing(true);
    try {
      await Promise.all([initialize(), loadKpiHealth()]);
      refreshStatus();
      toast({
        title: "System Refreshed",
        description: "System status has been updated",
      });
    } catch {
      toast({
        title: "Refresh Failed",
        description: "Failed to refresh system status",
        variant: "destructive",
      });
    } finally {
      setIsRefreshing(false);
    }
  };

  const hardwareIssues = systemStatus?.overall.errors.length ?? 0;
  const hardwareHealthy = systemStatus ? systemStatus.overall.isHealthy && hardwareIssues === 0 : null;

  return (
    <div className="flex min-h-screen w-full flex-col bg-gradient-to-br from-orange-50 via-amber-50 to-yellow-100 dark:from-orange-950 dark:via-amber-950 dark:to-yellow-950">
      <header className="workspace-navbar border-orange-200 bg-white/85 dark:border-orange-700 dark:bg-gray-900/85">
        <div className="workspace-navbar-inner">
          <div className="workspace-navbar-brand">
            <Link
              href="/"
              className="flex min-w-0 items-center gap-2 transition-opacity hover:opacity-80"
            >
              <ArrowLeft className="h-5 w-5 shrink-0 text-orange-600 dark:text-orange-400" />
              <LogoDisplay size="sm" />
              <Monitor className="hidden h-5 w-5 shrink-0 text-orange-600 dark:text-orange-400 sm:block" />
              <h1 className="truncate text-base font-semibold text-gray-800 dark:text-gray-200 sm:text-lg">
                System Monitoring
              </h1>
            </Link>
          </div>
          <div className="workspace-navbar-actions">
            <Button
              variant="outline"
              size="sm"
              onClick={handleRefresh}
              disabled={isRefreshing}
              className="h-9 rounded-xl border-orange-200 text-orange-700 hover:bg-orange-50 dark:border-orange-700 dark:text-orange-300 dark:hover:bg-orange-900/20"
            >
              <RefreshCw
                className={`mr-1.5 h-4 w-4 shrink-0 ${isRefreshing ? "animate-spin" : ""}`}
              />
              Refresh
            </Button>
            <Button
              asChild
              variant="outline"
              size="sm"
              className="h-9 rounded-xl border-orange-200 text-orange-700 hover:bg-orange-50 dark:border-orange-700 dark:text-orange-300 dark:hover:bg-orange-900/20"
            >
              <Link href="/settings">
                <Settings className="mr-1.5 h-4 w-4 shrink-0" />
                Settings
              </Link>
            </Button>
          </div>
        </div>
      </header>

      <main className="flex-1 px-3 py-4 sm:p-4 md:p-6">
        <div className="mx-auto w-full max-w-7xl space-y-4 sm:space-y-6">
          {/* System Status Overview */}
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
            <Card className="border-orange-200 dark:border-orange-700 bg-white/70 dark:bg-gray-800/70 backdrop-blur-sm">
              <CardContent className="pt-4">
                <div className="flex items-center gap-2">
                  <Activity className="h-4 w-4 text-blue-500" />
                  <div>
                    <p className="text-sm font-medium">System Status</p>
                    <p className="text-xs text-muted-foreground">
                      {isInitialized ? "Initialized" : "Initializing..."}
                    </p>
                  </div>
                </div>
              </CardContent>
            </Card>

            <Card className="border-orange-200 dark:border-orange-700 bg-white/70 dark:bg-gray-800/70 backdrop-blur-sm">
              <CardContent className="pt-4">
                <div className="flex items-center gap-2">
                  <HardDrive
                    className={`h-4 w-4 ${
                      hardwareHealthy === null
                        ? "text-muted-foreground"
                        : hardwareHealthy
                          ? "text-emerald-600"
                          : "text-amber-600"
                    }`}
                  />
                  <div>
                    <p className="text-sm font-medium">Hardware Health</p>
                    <p className="text-xs text-muted-foreground">
                      {hardwareHealthy === null
                        ? "Checking..."
                        : hardwareHealthy
                          ? "Healthy"
                          : "Issues Detected"}
                    </p>
                  </div>
                </div>
              </CardContent>
            </Card>

            <Card className="border-orange-200 dark:border-orange-700 bg-white/70 dark:bg-gray-800/70 backdrop-blur-sm">
              <CardContent className="pt-4">
                <div className="flex items-center gap-2">
                  <Database className="h-4 w-4 text-purple-500" />
                  <div>
                    <p className="text-sm font-medium">Services</p>
                    <p className="text-xs text-muted-foreground">
                      {connectedServicesCount !== null
                        ? `${connectedServicesCount} Connected${dbHealthy ? " (DB Online)" : ""}`
                        : "Checking..."}
                    </p>
                  </div>
                </div>
              </CardContent>
            </Card>

            <Card className="border-orange-200 dark:border-orange-700 bg-white/70 dark:bg-gray-800/70 backdrop-blur-sm">
              <CardContent className="pt-4">
                <div className="flex items-center gap-2">
                  <Shield className="h-4 w-4 text-orange-500" />
                  <div>
                    <p className="text-sm font-medium">Security</p>
                    <p className="text-xs text-muted-foreground">
                      {systemStatus?.overall.errors.length || 0} Issues
                    </p>
                  </div>
                </div>
              </CardContent>
            </Card>
          </div>

          {/* Main Dashboard */}
          <Tabs defaultValue="overview" className="w-full">
            <TabsList className="grid h-auto w-full grid-cols-2 sm:grid-cols-4 overflow-hidden rounded-xl border border-orange-200 bg-white/70 p-1 shadow-lg dark:border-orange-700 dark:bg-gray-800/70 sm:rounded-full">
              <TabsTrigger
                value="overview"
                className="data-[state=active]:bg-gradient-to-r data-[state=active]:from-orange-500 data-[state=active]:via-amber-500 data-[state=active]:to-yellow-500 data-[state=active]:text-white data-[state=active]:shadow-lg"
              >
                <Monitor className="mr-1 h-4 w-4 sm:mr-2" />
                <span className="hidden sm:inline">Overview</span><span className="sm:hidden">View</span>
              </TabsTrigger>
              <TabsTrigger
                value="diagnostics"
                className="data-[state=active]:bg-gradient-to-r data-[state=active]:from-orange-500 data-[state=active]:via-amber-500 data-[state=active]:to-yellow-500 data-[state=active]:text-white data-[state=active]:shadow-lg"
              >
                <Database className="mr-1 h-4 w-4 sm:mr-2" />
                Diagnostics
              </TabsTrigger>
              <TabsTrigger
                value="audit"
                className="data-[state=active]:bg-gradient-to-r data-[state=active]:from-orange-500 data-[state=active]:via-amber-500 data-[state=active]:to-yellow-500 data-[state=active]:text-white data-[state=active]:shadow-lg"
              >
                <Shield className="mr-1 h-4 w-4 sm:mr-2" />
                Audit Logs
              </TabsTrigger>
              <TabsTrigger
                value="events"
                className="data-[state=active]:bg-gradient-to-r data-[state=active]:from-orange-500 data-[state=active]:via-amber-500 data-[state=active]:to-yellow-500 data-[state=active]:text-white data-[state=active]:shadow-lg"
              >
                <Activity className="mr-1 h-4 w-4 sm:mr-2" />
                Events
              </TabsTrigger>
            </TabsList>

            <TabsContent value="overview" className="mt-6">
              <SystemDashboard />
            </TabsContent>

            <TabsContent value="diagnostics" className="mt-6">
              <AdminDiagnosticsPanel />
            </TabsContent>

            <TabsContent value="audit" className="mt-6">
              <AdminAuditLogsPanel />
            </TabsContent>

            <TabsContent value="events" className="mt-6">
              <AdminSystemEventsPanel />
            </TabsContent>
          </Tabs>
        </div>
      </main>
    </div>
  );
}

export default function SystemPage() {
  return (
    <RoleGuard section="system" allowedRoles={["admin", "manager"]}>
      <SystemContent />
    </RoleGuard>
  );
}
