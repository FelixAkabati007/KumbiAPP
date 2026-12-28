import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import React from "react";
import { render, act } from "@testing-library/react";
import { DomSanitizer } from "@/components/dom-sanitizer";

vi.mock("next/navigation", () => ({
  usePathname: () => "/hotels/reservations",
}));

describe("DomSanitizer", () => {
  beforeEach(() => {
    document.body.innerHTML = "";
    document.body.removeAttribute("data-kumbi-app");
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    document.body.innerHTML = "";
    document.body.removeAttribute("data-kumbi-app");
  });

  it("eradicates foreign Azure 403 Forbidden watermark headings from document.body", async () => {
    const azureHeader = document.createElement("h2");
    azureHeader.textContent = "Error 403 - Forbidden";
    document.body.appendChild(azureHeader);

    const azureSubheader = document.createElement("h3");
    azureSubheader.textContent = "The web app you have attempted to reach has blocked your access.";
    document.body.appendChild(azureSubheader);

    render(<DomSanitizer />);

    act(() => {
      vi.advanceTimersByTime(100);
    });

    expect(document.body.contains(azureHeader)).toBe(false);
    expect(document.body.contains(azureSubheader)).toBe(false);
    expect(document.body.textContent).not.toContain("Error 403 - Forbidden");
    expect(document.body.textContent).not.toContain("blocked your access");
  });

  it("still eradicates nested 403 watermarks even inside containers while preserving app dialogs", async () => {
    // Reproduce regression where body or wrapper had attributes and a nested overlay appeared beside a dialog
    document.body.setAttribute("data-kumbi-app", "root");

    const appWrapper = document.createElement("div");
    appWrapper.id = "kumbi-app-root";
    const rogueHeading = document.createElement("h1");
    rogueHeading.textContent = "Error 403 - Forbidden";
    const rogueDesc = document.createElement("p");
    rogueDesc.textContent = "The web app you have attempted to reach has blocked your access.";
    const reservationDialog = document.createElement("div");
    reservationDialog.setAttribute("role", "dialog");
    reservationDialog.textContent = "Create New Reservation";

    appWrapper.appendChild(rogueHeading);
    appWrapper.appendChild(rogueDesc);
    appWrapper.appendChild(reservationDialog);
    document.body.appendChild(appWrapper);

    render(<DomSanitizer />);

    act(() => {
      vi.advanceTimersByTime(100);
    });

    expect(document.body.contains(appWrapper)).toBe(true);
    expect(document.body.contains(reservationDialog)).toBe(true);
    expect(document.body.contains(rogueHeading)).toBe(false);
    expect(document.body.contains(rogueDesc)).toBe(false);
  });

  it("removes dynamically injected foreign watermark nodes via MutationObserver", async () => {
    render(<DomSanitizer />);

    const rogueDiv = document.createElement("div");
    rogueDiv.textContent = "The web app you have attempted to reach has blocked your access.";
    document.body.appendChild(rogueDiv);

    await act(async () => {
      vi.advanceTimersByTime(250);
    });

    expect(document.body.contains(rogueDiv)).toBe(false);
  });
});
