"use client";

import type { ReactNode } from "react";
import Link from "next/link";
import { ExternalLink } from "lucide-react";
import { Button } from "@/components/ui/button";

export function SplitWorkspacePanel({
  title,
  description,
  icon,
  href,
  lazy = false,
}: {
  title: string;
  description: string;
  icon: ReactNode;
  href: string;
  lazy?: boolean;
}) {
  return (
    <section className="flex min-h-[32rem] min-w-0 flex-col overflow-hidden rounded-2xl border border-orange-200 bg-background/80 shadow-lg backdrop-blur sm:min-h-[38rem] sm:rounded-3xl dark:border-orange-700">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-orange-200 px-3 py-3 sm:px-4 dark:border-orange-700">
        <div className="flex min-w-0 items-center gap-3">
          <div className="shrink-0 rounded-2xl bg-orange-100 p-2 text-orange-700 dark:bg-orange-900/40 dark:text-orange-300">
            {icon}
          </div>
          <div className="min-w-0">
            <h2 className="truncate font-bold">{title}</h2>
            <p className="truncate text-sm text-muted-foreground">{description}</p>
          </div>
        </div>
        <Link href={href} target="_blank" rel="noreferrer" className="ml-auto">
          <Button variant="outline" size="sm" className="gap-2">
            <ExternalLink className="h-4 w-4" />
            Open
          </Button>
        </Link>
      </div>
      <iframe
        title={description}
        loading={lazy ? "lazy" : undefined}
        src={href}
        className="min-h-0 flex-1 border-0"
      />
    </section>
  );
}
