"use client";

import React, { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Button } from "@/components/ui/button";
import { Settings, User as UserIcon, LogOut, Type, Monitor } from "lucide-react";
import { useAuth } from "@/components/auth-provider";
import { canAccessPageRoute } from "@/lib/roles";

type TextScale = "normal" | "lg" | "xl";

const TEXT_SCALE_OPTIONS: Array<{ value: TextScale; label: string; hint: string }> = [
  { value: "normal", label: "Standard", hint: "100%" },
  { value: "lg", label: "Large", hint: "112%" },
  { value: "xl", label: "Extra Large", hint: "125%" },
];

function applyTextScalePreference(scale: TextScale) {
  if (typeof document === "undefined") return;
  if (scale === "normal") {
    document.documentElement.removeAttribute("data-text-scale");
  } else {
    document.documentElement.setAttribute("data-text-scale", scale);
  }
  try {
    localStorage.setItem("kumbi_text_scale", scale);
  } catch {
    // ignore storage restriction
  }
}

function getInitials(nameOrEmail?: string | null) {
  if (!nameOrEmail) return "UA";
  const str = nameOrEmail.split("@")[0];
  const parts = str.split(/[\s._-]+/).filter(Boolean);
  if (parts.length === 0) return (str[0] ?? "U").toUpperCase();
  return (parts[0][0] + (parts[1]?.[0] ?? "")).toUpperCase();
}

export function UserNav() {
  const { user, logout } = useAuth();
  const [avatarSrc, setAvatarSrc] = useState<string>("");
  const [textScale, setTextScale] = useState<TextScale>("normal");

  useEffect(() => {
    try {
      const saved = localStorage.getItem("kumbi_text_scale");
      if (saved === "lg" || saved === "xl") {
        setTextScale(saved);
        applyTextScalePreference(saved);
      }
    } catch {
      // ignore
    }
  }, []);

  const handleSelectTextScale = (scale: TextScale) => {
    setTextScale(scale);
    applyTextScalePreference(scale);
  };

  const storageKey = useMemo(
    () => (user?.id ? `user_avatar_${user.id}` : "user_avatar_anonymous"),
    [user?.id],
  );

  // Seed avatar from the authenticated user's persisted avatar_url whenever
  // the user changes (login, refresh, session restore).
  useEffect(() => {
    setAvatarSrc(user?.avatar_url || "");
  }, [user?.id, user?.avatar_url]);

  useEffect(() => {
    function updateAvatar(e?: Event) {
      if (e instanceof CustomEvent && e.detail?.src !== undefined) {
        setAvatarSrc(e.detail.src);
      }
    }
    window.addEventListener("avatarUpdated", updateAvatar as EventListener);
    return () => {
      window.removeEventListener(
        "avatarUpdated",
        updateAvatar as EventListener,
      );
    };
  }, [storageKey]);

  const initials = getInitials(user?.name || user?.email || user?.id);

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          className="h-9 w-9 rounded-full p-0 focus:ring-2 focus:ring-ring focus:ring-offset-2 sm:h-10 sm:w-10"
          aria-label="Open user menu"
        >
          <Avatar className="pointer-events-none h-9 w-9 sm:h-10 sm:w-10">
            {avatarSrc ? (
              <AvatarImage src={avatarSrc} alt="User avatar" />
            ) : (
              <AvatarFallback aria-label="User avatar fallback">
                {initials}
              </AvatarFallback>
            )}
          </Avatar>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-56">
        <DropdownMenuLabel className="flex items-center gap-2">
          <UserIcon className="h-4 w-4" aria-hidden="true" />
          <span className="truncate">
            {user?.name || user?.email || user?.id || "Guest"}
          </span>
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        <DropdownMenuItem asChild>
          <Link href="/account" aria-label="Open My Account">
            <span className="flex items-center gap-2">
              <UserIcon className="h-4 w-4" aria-hidden="true" />
              My Account
            </span>
          </Link>
        </DropdownMenuItem>
        {canAccessPageRoute(user?.role, "/system") && (
          <DropdownMenuItem asChild>
            <Link href="/system" aria-label="Open System Monitoring">
              <span className="flex items-center gap-2">
                <Monitor className="h-4 w-4" aria-hidden="true" />
                System Monitoring
              </span>
            </Link>
          </DropdownMenuItem>
        )}
        {canAccessPageRoute(user?.role, "/settings") && (
          <DropdownMenuItem asChild>
            <Link href="/settings" aria-label="Open Settings">
              <span className="flex items-center gap-2">
                <Settings className="h-4 w-4" aria-hidden="true" />
                Settings
              </span>
            </Link>
          </DropdownMenuItem>
        )}
        <DropdownMenuSeparator />
        <div className="px-2 py-1.5" role="group" aria-label="Readable text size">
          <div className="mb-1.5 flex items-center gap-1.5 text-xs font-semibold text-muted-foreground">
            <Type className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Text Size</span>
          </div>
          <div className="grid grid-cols-3 gap-1">
            {TEXT_SCALE_OPTIONS.map((option) => {
              const active = textScale === option.value;
              return (
                <button
                  key={option.value}
                  type="button"
                  onClick={() => handleSelectTextScale(option.value)}
                  aria-pressed={active}
                  title={`${option.label} text size (${option.hint})`}
                  className={
                    active
                      ? "min-h-8 rounded-lg bg-orange-600 px-1.5 py-1 text-[11px] font-semibold text-white shadow-sm"
                      : "min-h-8 rounded-lg border border-border bg-background px-1.5 py-1 text-[11px] font-medium text-foreground hover:bg-muted"
                  }
                >
                  {option.hint}
                </button>
              );
            })}
          </div>
        </div>
        <DropdownMenuSeparator />
        <DropdownMenuItem onClick={() => logout?.()} aria-label="Sign out">
          <span className="flex items-center gap-2">
            <LogOut className="h-4 w-4" aria-hidden="true" />
            Sign out
          </span>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export default UserNav;
