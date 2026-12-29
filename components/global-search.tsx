"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { Search, Command, ArrowRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { canEditRecipes, managementRoles, rolePermissions, type AppSection, type UserRole } from "@/lib/roles";

const destinations: Array<{ section: AppSection | "all"; label: string; description: string; href: string; managementOnly?: boolean }> = [
  { section: "pos", label: "POS Terminal", description: "Create orders and manage checkout", href: "/pos" },
  { section: "kitchen", label: "Kitchen Display", description: "View active kitchen tickets", href: "/kitchen" },
  { section: "orderBoard", label: "Order Board", description: "Track order progress", href: "/order-display" },
  { section: "menu", label: "Menu Management", description: "Manage menu items and pricing", href: "/menu" },
  { section: "inventory", label: "Inventory", description: "Review stock and availability", href: "/inventory" },
  { section: "inventory", label: "Recipes & Inventory Split", description: "Edit recipes beside live inventory stock", href: "/menu-inventory-split-workspace" },
  { section: "reports", label: "Reports", description: "Review operational reports", href: "/reports" },
  { section: "finance", label: "Finance", description: "Review finance workflows and P&L", href: "/finance" },
  { section: "finance", label: "Operating Expenses", description: "Submit and pay operational expenses", href: "/expenses" },
  { section: "finance", label: "Payroll & Compensation", description: "Manage staff pay profiles and payroll runs", href: "/payroll" },
  { section: "refunds", label: "Refund Management", description: "Review, confirm, and payout customer refunds", href: "/refunds" },
  { section: "payments", label: "Payments", description: "Manage payment records", href: "/payments" },
  { section: "receipt", label: "Receipts", description: "Lookup and print transaction receipts", href: "/receipt" },
  { section: "rooms", label: "Rooms", description: "Manage hotel rooms", href: "/hotels/rooms" },
  { section: "reservations", label: "Reservations", description: "Manage guest reservations", href: "/hotels/reservations" },
  { section: "checkIn", label: "Check-In / Check-Out & Folios", description: "Manage arrivals, folios, and VIP waivers", href: "/hotels/check-in" },
  { section: "housekeeping", label: "Housekeeping", description: "Coordinate housekeeping tasks", href: "/hotels/housekeeping" },
  { section: "maintenance", label: "Maintenance", description: "Resolve maintenance issues", href: "/hotels/maintenance" },
  { section: "operations", label: "Operations", description: "Coordinate operational work", href: "/operations" },
  { section: "events", label: "Event Organization", description: "Plan and coordinate events", href: "/events" },
  { section: "gym", label: "Gym & Fitness", description: "Book gym sessions, memberships, and settlements", href: "/gym" },
  { section: "system", label: "System Controls", description: "Diagnostics, audit logs, and hardware monitoring", href: "/system" },
  { section: "system", label: "Application Settings", description: "Configure staff, schedules, tax, and resets", href: "/settings" },
  { section: "all", label: "Attendance Register", description: "Track staff check-in/out and leave requests", href: "/attendance" },
  { section: "all", managementOnly: true, label: "Attendance Reports", description: "Management attendance summary & exception approvals", href: "/attendance/reports" },
  { section: "all", label: "Staff Performance", description: "Review and award workforce points", href: "/performance" },
  { section: "all", label: "Complaints & Grievances", description: "Review and resolve staff or guest escalations", href: "/complaints" },
  { section: "all", label: "Announcements", description: "Publish management notices to eligible roles", href: "/announcements" },
];

export function GlobalSearch({ role }: { role?: string | null }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const userRole = role as UserRole;
  const destinationsList = useMemo(() => {
    const maintenanceHref = rolePermissions[userRole]?.operations
      ? "/hotels/maintenance"
      : "/hotels/housekeeping?tab=maintenance";
    const hasFullMenuAccess = Boolean(rolePermissions[userRole]?.menu);
    return destinations.map((item) => {
      if (item.section === "maintenance") {
        return { ...item, href: maintenanceHref };
      }
      if (item.href === "/menu" && !hasFullMenuAccess && canEditRecipes(userRole)) {
        return {
          ...item,
          label: "Recipes & Menu",
          description: "Manage dish recipes, ingredients, and cooking steps",
        };
      }
      if (item.href === "/attendance" && userRole && !managementRoles.includes(userRole)) {
        return {
          ...item,
          href: "/staff/attendance",
          description: "Check in/out, view shift schedule, leave & points",
        };
      }
      return item;
    });
  }, [userRole]);
  const permitted = useMemo(
    () =>
      destinationsList.filter((item) => {
        if (item.managementOnly && !managementRoles.includes(userRole)) return false;
        if (item.href === "/menu") {
          return Boolean(rolePermissions[userRole]?.menu || canEditRecipes(userRole));
        }
        if (item.href === "/menu-inventory-split-workspace") {
          return Boolean(
            (rolePermissions[userRole]?.menu || canEditRecipes(userRole)) &&
              rolePermissions[userRole]?.inventory,
          );
        }
        return item.section === "all" || Boolean(rolePermissions[userRole]?.[item.section]);
      }),
    [destinationsList, userRole],
  );
  const results = useMemo(() => {
    const normalized = query.trim().toLowerCase();
    if (!normalized) return permitted;
    return permitted.filter((item) => `${item.label} ${item.description}`.toLowerCase().includes(normalized));
  }, [permitted, query]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setOpen(true);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  function navigate(href: string) {
    setOpen(false);
    setQuery("");
    router.push(href);
  }

  return (
    <Dialog open={open} onOpenChange={(nextOpen) => { setOpen(nextOpen); if (!nextOpen) setQuery(""); }}>
      <DialogTrigger asChild>
        <Button
          variant="outline"
          size="sm"
          className="h-10 w-10 sm:w-full p-0 sm:px-3 justify-center sm:justify-between gap-2 rounded-2xl border-orange-200/90 bg-background/90 text-orange-700 shadow-sm hover:bg-orange-50/80 dark:border-orange-700/80 dark:text-orange-300 dark:hover:bg-orange-900/20"
          aria-label="Open global search"
        >
          <div className="flex items-center gap-2 min-w-0">
            <Search className="h-4 w-4 shrink-0 text-orange-600 dark:text-orange-400" aria-hidden="true" />
            <span className="hidden sm:inline text-xs sm:text-sm font-normal text-muted-foreground truncate">
              Search workspaces...
            </span>
          </div>
          <kbd className="hidden rounded border border-orange-200 bg-orange-50/50 px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground sm:inline dark:border-orange-700 dark:bg-orange-950/30 shrink-0">
            ⌘K
          </kbd>
        </Button>
      </DialogTrigger>
      <DialogContent className="top-[10%] sm:top-[18%] w-[calc(100vw-1.25rem)] sm:w-full sm:max-w-xl translate-y-0 overflow-hidden rounded-2xl sm:rounded-3xl border-orange-200 p-0 dark:border-orange-800">
        <DialogHeader className="border-b border-orange-100 bg-orange-50/70 px-5 py-4 dark:border-orange-900 dark:bg-orange-950/40">
          <DialogTitle className="flex items-center gap-2 text-lg"><Command className="h-4 w-4 text-orange-600" />Global search</DialogTitle>
          <DialogDescription>Find a permitted workspace or feature.</DialogDescription>
        </DialogHeader>
        <div className="p-4">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-muted-foreground" aria-hidden="true" />
            <Input autoFocus value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search workspaces..." className="h-11 rounded-2xl pl-9" aria-label="Search workspaces" />
          </div>
          <div className="vertical-scroll-panel mt-3 max-h-72 pr-1" role="listbox" aria-label="Search results">
            {results.length ? results.map((item) => <button key={`${item.section}:${item.href}`} type="button" className="flex w-full items-center justify-between rounded-2xl px-3 py-3 text-left transition hover:bg-orange-50 focus-visible:bg-orange-50 focus-visible:outline-none dark:hover:bg-orange-950/40 dark:focus-visible:bg-orange-950/40" onClick={() => navigate(item.href)}><span><span className="block font-medium">{item.label}</span><span className="block text-sm text-muted-foreground">{item.description}</span></span><ArrowRight className="h-4 w-4 text-orange-600" aria-hidden="true" /></button>) : <p className="px-3 py-8 text-center text-sm text-muted-foreground">No permitted workspaces match your search.</p>}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
