"use client";

import { useEffect } from "react";
import { usePathname } from "next/navigation";

const FOREIGN_403_SIGNATURES = [
  "The web app you have attempted to reach has blocked your access",
  "Error 403 - Forbidden",
] as const;

function hasForeign403Text(text: string): boolean {
  return FOREIGN_403_SIGNATURES.some((sig) => text.includes(sig));
}

function isProtectedContainer(el: Element): boolean {
  return (
    el === document.body ||
    el === document.documentElement ||
    el.id === "kumbi-app-root" ||
    Boolean(el.closest("[role='dialog'], [role='alert'], [role='alertdialog']")) ||
    Boolean(el.querySelector("form, input, button, main, header"))
  );
}

function removeForeignLeafNodes(root: Element) {
  const candidates = root.querySelectorAll("h1, h2, h3, h4, p, div, span, section");
  for (const el of Array.from(candidates)) {
    if (isProtectedContainer(el)) continue;
    const text = el.textContent || "";
    if (hasForeign403Text(text)) {
      el.remove();
    }
  }
}

function checkAndRemoveForeignNode(node: Node) {
  if (!(node instanceof Element)) return;
  const text = node.textContent || "";
  if (!hasForeign403Text(text)) return;

  if (isProtectedContainer(node)) {
    removeForeignLeafNodes(node);
    return;
  }

  node.remove();
}

export function sanitizeForeign403Dom() {
  if (typeof document === "undefined") return;
  try {
    if (document.documentElement) {
      for (const child of Array.from(document.documentElement.children)) {
        if (child !== document.body && child.tagName !== "HEAD") {
          checkAndRemoveForeignNode(child);
        }
      }
    }
    if (document.body) {
      for (const child of Array.from(document.body.children)) {
        checkAndRemoveForeignNode(child);
      }
      removeForeignLeafNodes(document.body);
    }
  } catch (err) {
    console.warn("[DOM Sanitizer] Cleanup encountered error:", err);
  }
}

/**
 * Global DOM Sanitizer & Error Guard
 *
 * Removes foreign gateway/proxy Azure App Service 403 overlays ("Error 403 - Forbidden /
 * The web app you have attempted to reach has blocked your access") cleanly on initial load,
 * route transitions, window focus/restore, and direct root DOM insertions.
 */
export function DomSanitizer() {
  const pathname = usePathname();

  useEffect(() => {
    sanitizeForeign403Dom();
    const timer1 = setTimeout(sanitizeForeign403Dom, 50);
    const timer2 = setTimeout(sanitizeForeign403Dom, 300);
    const timer3 = setTimeout(sanitizeForeign403Dom, 1200);

    const handleRestore = () => sanitizeForeign403Dom();
    window.addEventListener("pageshow", handleRestore);
    window.addEventListener("focus", handleRestore);

    // Watch ONLY direct child additions to document.body and document.documentElement (subtree: false)
    // so normal React typing, form inputs, and 1-second clock ticks incur zero MutationObserver overhead.
    let bodyObserver: MutationObserver | null = null;
    let htmlObserver: MutationObserver | null = null;
    if (typeof MutationObserver !== "undefined") {
      const onMutations = (mutations: MutationRecord[]) => {
        for (const mutation of mutations) {
          mutation.addedNodes.forEach((added) => checkAndRemoveForeignNode(added));
        }
      };
      if (document.body) {
        bodyObserver = new MutationObserver(onMutations);
        bodyObserver.observe(document.body, {
          childList: true,
          subtree: false,
        });
      }
      if (document.documentElement) {
        htmlObserver = new MutationObserver(onMutations);
        htmlObserver.observe(document.documentElement, {
          childList: true,
          subtree: false,
        });
      }
    }

    return () => {
      clearTimeout(timer1);
      clearTimeout(timer2);
      clearTimeout(timer3);
      window.removeEventListener("pageshow", handleRestore);
      window.removeEventListener("focus", handleRestore);
      if (bodyObserver) bodyObserver.disconnect();
      if (htmlObserver) htmlObserver.disconnect();
    };
  }, [pathname]);

  return null;
}
