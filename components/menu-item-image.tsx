"use client";

import React, { useState } from "react";
import Image from "next/image";
import { ImageIcon } from "lucide-react";
import { cn } from "@/lib/utils";

const ALLOWED_IMAGE_HOSTS = new Set([
  "scontent.facc5-2.fna.fbcdn.net",
  "images.unsplash.com",
  "public.blob.vercel-storage.com",
]);

export function isOptimizableMenuImageUrl(src: string): boolean {
  if (!src.startsWith("http://") && !src.startsWith("https://")) {
    return false;
  }
  try {
    const { hostname } = new URL(src);
    return (
      ALLOWED_IMAGE_HOSTS.has(hostname) ||
      hostname.endsWith(".public.blob.vercel-storage.com")
    );
  } catch {
    return false;
  }
}

export interface MenuItemImageProps {
  src?: string | null;
  alt: string;
  sizes: string;
  className?: string;
  iconClassName?: string;
  grayscale?: boolean;
}

/**
 * Renders a menu item photo inside a sized `aspect-[...]` container with
 * consistent `next/image` host handling and a clean icon fallback on load errors.
 */
export function MenuItemImage({
  src,
  alt,
  sizes,
  className = "object-contain p-1",
  iconClassName = "h-8 w-8 text-muted-foreground",
  grayscale = false,
}: MenuItemImageProps) {
  const normalizedSrc = src?.trim() || "";
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const showFallback = !normalizedSrc || failedSrc === normalizedSrc;

  if (showFallback) {
    return (
      <div
        className={cn(
          "flex h-full w-full items-center justify-center",
          grayscale && "grayscale",
        )}
      >
        <ImageIcon className={iconClassName} />
      </div>
    );
  }

  const optimized = isOptimizableMenuImageUrl(normalizedSrc);

  return (
    <div className={cn("relative h-full w-full", grayscale && "grayscale")}>
      <Image
        src={normalizedSrc}
        alt={alt}
        fill
        unoptimized={!optimized}
        className={className}
        sizes={sizes}
        onError={() => setFailedSrc(normalizedSrc)}
        onLoad={(event) => {
          const imgEl = event.currentTarget as HTMLImageElement;
          if (!imgEl.naturalWidth) {
            setFailedSrc(normalizedSrc);
          }
        }}
      />
    </div>
  );
}
