"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import { ArrowLeft } from "lucide-react";
import { LogoDisplay } from "@/components/logo-display";
import { Button } from "@/components/ui/button";
import { PropertyClock } from "@/components/property-clock";

export function WorkspaceHeader({
  title,
  eyebrow = "Workspace",
  children,
}: {
  title: string;
  eyebrow?: string;
  children?: ReactNode;
}) {
  return (
    <header className="workspace-navbar border-orange-200 bg-background/90 dark:border-orange-700">
      <div className="workspace-navbar-inner">
        <div className="workspace-navbar-brand gap-2.5 sm:gap-3">
          <Link href="/" aria-label="Back to dashboard" className="shrink-0">
            <Button variant="outline" size="icon" className="h-10 w-10 rounded-xl border-orange-200 dark:border-orange-700">
              <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            </Button>
          </Link>
          <Link href="/" className="flex min-w-0 items-center gap-2.5 hover:opacity-80" aria-label="Open dashboard">
            <LogoDisplay size="sm" />
            <div className="min-w-0">
              <p className="hidden truncate text-xs font-semibold uppercase tracking-[0.14em] text-orange-700 dark:text-orange-300 sm:block">
                {eyebrow}
              </p>
              <h1 className="truncate text-base font-bold sm:text-lg md:text-xl">{title}</h1>
            </div>
          </Link>
        </div>
        <div className="workspace-navbar-actions">
          <PropertyClock compact />
          {children}
        </div>
      </div>
    </header>
  );
}
