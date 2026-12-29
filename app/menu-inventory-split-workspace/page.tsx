"use client";

import Link from "next/link";
import { Menu, Package } from "lucide-react";
import { useAuth } from "@/components/auth-provider";
import { Button } from "@/components/ui/button";
import { WorkspaceHeader } from "@/components/workspace-header";
import { SplitWorkspacePanel } from "@/components/workspace/split-panel-card";
import { canEditRecipes, rolePermissions, type UserRole } from "@/lib/roles";

export default function MenuInventorySplitWorkspacePage() {
  const { user } = useAuth();
  const access = user ? rolePermissions[user.role as UserRole] : undefined;
  const canMenuOrRecipes = Boolean(access?.menu || canEditRecipes(user?.role));
  const allowed = Boolean(canMenuOrRecipes && access?.inventory);

  if (!allowed) {
    return <main className="flex min-h-screen items-center justify-center p-6"><section className="max-w-md space-y-4 text-center"><h1 className="text-xl font-bold">Access restricted</h1><p className="text-muted-foreground">Your role is not permitted to use the Menu Management and Inventory workspace.</p><Link href="/"><Button>Return to dashboard</Button></Link></section></main>;
}


  return (
    <main className="flex min-h-screen flex-col bg-gradient-to-br from-orange-50 via-amber-50 to-yellow-100 text-foreground dark:from-orange-950 dark:via-amber-950 dark:to-yellow-950">
      <WorkspaceHeader title={access?.menu ? "Menu Management + Inventory" : "Recipes + Inventory"} eyebrow="Single-screen workspace">
        <p className="text-sm text-muted-foreground">Manage dish recipes alongside live stock availability</p>
      </WorkspaceHeader>
      <section className="grid min-h-0 flex-1 gap-3 p-3 sm:gap-4 sm:p-4 lg:grid-cols-2">
        <SplitWorkspacePanel
          title={access?.menu ? "Menu Management" : "Recipes & Menu"}
          description={access?.menu ? "Create and manage menu items" : "Edit dish ingredients and cooking steps"}
          icon={<Menu className="h-5 w-5" />}
          href="/menu"
          lazy
        />
        <SplitWorkspacePanel title="Inventory" description="Track stock and inventory items" icon={<Package className="h-5 w-5" />} href="/inventory" lazy />
      </section>
    </main>
  );
}
