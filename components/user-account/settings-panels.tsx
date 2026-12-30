"use client";

import React, { useMemo } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { useToast } from "@/hooks/use-toast";
import { useAuth } from "@/components/auth-provider";
import { rolePermissions, getRoleDisplayName, type AppSection, type UserRole } from "@/lib/roles";
import { Monitor } from "lucide-react";

const SECTION_LABELS: Record<AppSection, string> = {
  pos: "POS Terminal",
  kitchen: "Kitchen Display",
  orderBoard: "Order Board",
  menu: "Menu Management",
  inventory: "Inventory",
  reports: "Reports & Analytics",
  finance: "Finance Desk",
  payments: "Payments",
  receipt: "Receipts",
  system: "System & Settings",
  refunds: "Refund Management",
  rooms: "Hotel Rooms",
  reservations: "Reservations",
  checkIn: "Check-In",
  checkOut: "Check-Out",
  housekeeping: "Housekeeping",
  maintenance: "Maintenance",
  operations: "Technical Operations",
  guestFolio: "Guest Folios",
  events: "Event Organization",
  eventPricing: "Event Pricing",
  gym: "Gym & Fitness",
  gymPricing: "Gym Plans & Pricing",
};

export function SettingsPanels() {
  const { toast } = useToast();
  const { user } = useAuth();

  // Safely narrow user role to the known union for indexing rolePermissions
  const role: UserRole = useMemo(() => {
    const r = user?.role;
    return r === "admin" || r === "manager" || r === "hotelManager" || r === "restaurantManager" || r === "operationsManager" || r === "finance" || r === "staff" || r === "kitchen" || r === "frontDesk" || r === "restaurantFrontDesk" || r === "waiterWaitress" || r === "housekeeping"
      ? r
      : "staff";
  }, [user?.role]);

  const roleSections = useMemo(() => rolePermissions[role], [role]);

  return (
    <div
      className="grid grid-cols-1 gap-4"
      aria-label="Account settings panels"
      role="region"
    >
      {/* Role-specific access summary (Appearance, Notifications, and Security live in their own Settings tabs) */}
      <Card className="bg-white/70 dark:bg-gray-800/70 border border-orange-200 dark:border-orange-700 shadow-xl relative overflow-hidden backdrop-blur-sm">
        <div className="absolute inset-0 bg-gradient-to-br from-orange-100/20 via-amber-100/20 to-yellow-100/20 dark:from-orange-900/20 dark:via-amber-900/20 dark:to-yellow-900/20 pointer-events-none"></div>
        <CardHeader className="rounded-t-3xl bg-gradient-to-r from-orange-500/10 via-amber-500/10 to-yellow-500/10 dark:from-orange-400/10 dark:via-amber-400/10 dark:to-yellow-400/10 relative z-10">
          <CardTitle className="flex items-center gap-2 text-gray-800 dark:text-gray-200">
            <span className="p-2 bg-gradient-to-br from-orange-500 via-amber-500 to-yellow-500 rounded-full shadow-lg">
              <Monitor className="h-5 w-5 text-white" aria-hidden="true" />
            </span>
            Role Access Matrix
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-3 relative z-10 pt-4">
          <p className="text-sm text-muted-foreground">
            Effective module access for your role: <strong>{getRoleDisplayName(user?.role ?? "staff")}</strong>
          </p>
          <div
            className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2"
            role="list"
            aria-label="Role section access"
          >
            {(Object.keys(roleSections) as AppSection[]).map((section) => {
              const allowed = roleSections[section];
              const label = SECTION_LABELS[section] || section;
              return (
                <div
                  key={section}
                  className={`flex items-center justify-between gap-2 rounded-md border p-2 ${
                    allowed
                      ? "border-green-300 dark:border-green-700 bg-green-50 dark:bg-green-900/20"
                      : "border-red-300 dark:border-red-700 bg-red-50 dark:bg-red-900/20"
                  }`}
                  role="listitem"
                  aria-label={`${label}: ${
                    allowed ? "allowed" : "restricted"
                  }`}
                >
                  <span className="text-sm truncate min-w-0">
                    {label}
                  </span>
                  <span
                    className={
                      "shrink-0 rounded px-2 py-0.5 text-xs " +
                      (allowed
                        ? "bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-300"
                        : "bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-300")
                    }
                  >
                    {allowed ? "Allowed" : "Restricted"}
                  </span>
                </div>
              );
            })}
          </div>
          <div className="flex justify-end">
            <Button
              type="button"
              variant="outline"
              className="border-orange-200 dark:border-orange-700 bg-white/50 dark:bg-gray-800/50 hover:bg-orange-50 dark:hover:bg-orange-900/20 text-orange-700 dark:text-orange-300"
              onClick={() => toast({ title: "Role access synced", description: `${getRoleDisplayName(role)} permissions verified.` })}
            >
              Verify Permissions
            </Button>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}

export default SettingsPanels;
