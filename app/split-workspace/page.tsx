"use client";

import Link from "next/link";
import { ChefHat, ExternalLink, Grid3X3, ShoppingCart } from "lucide-react";
import { useAuth } from "@/components/auth-provider";
import { Button } from "@/components/ui/button";
import { WorkspaceHeader } from "@/components/workspace-header";
import { rolePermissions, type UserRole } from "@/lib/roles";

export default function SplitWorkspacePage() {
  const { user } = useAuth();
  const access = user ? rolePermissions[user.role as UserRole] : undefined;
  const canPos = Boolean(access?.pos);
  const canKitchen = Boolean(access?.kitchen);
  const canOrderBoard = Boolean(access?.orderBoard);

  if (!canPos && !canKitchen && !canOrderBoard) {
    return (
      <main className="flex min-h-screen items-center justify-center p-6">
        <section className="max-w-md space-y-4 text-center">
          <h1 className="text-xl font-bold">Access restricted</h1>
          <p className="text-muted-foreground">Your role is not permitted to use the Restaurant Split Workspace.</p>
          <Link href="/"><Button>Return to dashboard</Button></Link>
        </section>
      </main>
    );
  }

  const isKitchenBoardMode = !canPos && canKitchen && canOrderBoard;
  const headerTitle = isKitchenBoardMode
    ? "Kitchen Display + Order Board"
    : canKitchen
      ? "POS + Kitchen Display"
      : "POS + Order Board";

  return (
    <main className="flex min-h-screen flex-col bg-gradient-to-br from-orange-50 via-amber-50 to-yellow-100 text-foreground dark:from-orange-950 dark:via-amber-950 dark:to-yellow-950">
      <WorkspaceHeader title={headerTitle} eyebrow="Single-screen workspace">
        <p className="text-sm text-muted-foreground">Optimized for one desktop without a secondary display</p>
      </WorkspaceHeader>

      <section className="grid flex-1 gap-4 p-4 lg:min-h-0 lg:grid-cols-2">
        {isKitchenBoardMode ? (
          <>
            <WorkspacePanel title="Kitchen Display" description="Active kitchen preparation tickets" icon={<ChefHat className="h-5 w-5" />} href="/kitchen" />
            <WorkspacePanel title="Order Board" description="Live service & table progress grid" icon={<Grid3X3 className="h-5 w-5" />} href="/order-display?mode=grid" />
          </>
        ) : (
          <>
            <WorkspacePanel title="Sales" description="POS Terminal" icon={<ShoppingCart className="h-5 w-5" />} href="/pos" />
            <WorkspacePanel title="Orders" description={canKitchen ? "Kitchen Display" : "Order Board"} icon={canKitchen ? <ChefHat className="h-5 w-5" /> : <Grid3X3 className="h-5 w-5" />} href={canKitchen ? "/kitchen" : "/order-display?mode=grid"} />
          </>
        )}
      </section>
    </main>
  );
}

function WorkspacePanel({ title, description, icon, href }: { title: string; description: string; icon: React.ReactNode; href: string }) {
  return (
    <section className="flex min-h-[38rem] flex-col overflow-hidden rounded-3xl border border-orange-200 bg-background/80 shadow-lg backdrop-blur dark:border-orange-700">
      <div className="flex items-center justify-between border-b border-orange-200 px-4 py-3 dark:border-orange-700">
        <div className="flex items-center gap-3">
          <div className="rounded-2xl bg-orange-100 p-2 text-orange-700 dark:bg-orange-900/40 dark:text-orange-300">{icon}</div>
          <div>
            <h2 className="font-bold">{title}</h2>
            <p className="text-sm text-muted-foreground">{description}</p>
          </div>
        </div>
        <Link href={href} target="_blank" rel="noreferrer">
          <Button variant="outline" size="sm" className="gap-2">
            <ExternalLink className="h-4 w-4" />
            Open
          </Button>
        </Link>
      </div>
      <iframe title={description} src={href} className="min-h-0 flex-1 border-0" />
    </section>
  );
}
