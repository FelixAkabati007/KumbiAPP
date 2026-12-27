"use client";

import { useEffect } from "react";

/**
 * Global DOM Sanitizer & Error Guard
 *
 * Scans document.body and the DOM tree to eradicate any lingering or cached
 * error messages (e.g., Azure App Service "Error 403 - Forbidden / The web app
 * you have attempted to reach has blocked your access") that may exist as
 * orphaned DOM nodes from previous blocked loads or PWA initializations.
 */
function checkAndRemoveForeignNode(node: Node) {
  if (!(node instanceof Element)) return;
  // Never scan inside our authenticated Next.js app container
  if (node.hasAttribute("data-kumbi-app") || node.closest("[data-kumbi-app]")) {
    return;
  }
  const text = node.textContent || "";
  if (
    text.includes("The web app you have attempted to reach has blocked your access") ||
    text.includes("Error 403 - Forbidden")
  ) {
    if (!node.closest("[role='dialog']") && !node.closest("[role='alert']")) {
      node.remove();
    }
  }
}

function sanitizeDom() {
  if (typeof document === "undefined" || !document.body) return;
  try {
    // Scan only top-level siblings outside data-kumbi-app="root" — O(1) vs scanning thousands of React nodes
    for (const child of Array.from(document.body.children)) {
      checkAndRemoveForeignNode(child);
    }
  } catch (err) {
    console.warn("[DOM Sanitizer] Cleanup encountered error:", err);
  }
}

export function DomSanitizer() {
  useEffect(() => {
    sanitizeDom();
    const timer1 = setTimeout(sanitizeDom, 250);

    // Watch ONLY direct child additions to document.body (subtree: false) so normal UI typing/clock ticks cost 0ms.
    let observer: MutationObserver | null = null;
    if (typeof MutationObserver !== "undefined") {
      observer = new MutationObserver((mutations) => {
        for (const mutation of mutations) {
          mutation.addedNodes.forEach((added) => checkAndRemoveForeignNode(added));
        }
      });
      observer.observe(document.body, {
        childList: true,
        subtree: false,
      });
    }

    return () => {
      clearTimeout(timer1);
      if (observer) {
        observer.disconnect();
      }
    };
  }, []);

  return null;
}
