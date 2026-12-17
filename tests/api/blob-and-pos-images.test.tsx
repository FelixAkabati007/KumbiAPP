import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { NextRequest } from "next/server";
import { canAccessApiRoute } from "@/lib/roles";
import { MenuItemImage, isOptimizableMenuImageUrl } from "@/components/menu-item-image";

const mockGetSession = vi.fn();
const mockGetDatabaseBlob = vi.fn();

vi.mock("@/lib/auth", () => ({
  getSession: () => mockGetSession(),
}));

vi.mock("@/lib/db", () => ({
  query: vi.fn(),
  transaction: vi.fn(),
}));

vi.mock("@/lib/blob-storage", () => ({
  getDatabaseBlob: (...args: unknown[]) => mockGetDatabaseBlob(...args),
}));

vi.mock("next/image", () => ({
  default: ({
    src,
    alt,
    unoptimized,
    fill: _fill,
    onError,
    onLoad,
    className,
  }: {
    src: string;
    alt: string;
    unoptimized?: boolean;
    fill?: boolean;
    onError?: React.ReactEventHandler<HTMLImageElement>;
    onLoad?: React.ReactEventHandler<HTMLImageElement>;
    className?: string;
  }) => (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={src}
      alt={alt}
      data-unoptimized={unoptimized ? "true" : "false"}
      className={className}
      onError={onError}
      onLoad={onLoad}
    />
  ),
}));

describe("blob API RBAC and POS menu image resilience", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetDatabaseBlob.mockResolvedValue({
      url: "/api/blob?pathname=menu-items%2Fdish.jpg",
      pathname: "menu-items/dish.jpg",
      contentType: "image/jpeg",
      size: 4,
      data: Buffer.from([1, 2, 3, 4]),
      etag: '"abc123"',
    });
  });

  afterEach(() => {
    cleanup();
  });

  it("allows Restaurant, POS, Kitchen, and Menu roles to reach /api/blob in middleware RBAC", () => {
    for (const role of [
      "restaurantFrontDesk",
      "waiterWaitress",
      "kitchen",
      "staff",
      "restaurantManager",
      "manager",
      "admin",
    ]) {
      expect(canAccessApiRoute(role, "/api/blob")).toBe(true);
    }
    expect(canAccessApiRoute("housekeeping", "/api/blob")).toBe(false);
  });

  it("serves menu-items blobs to Restaurant POS roles and keeps inventory-evidence restricted", async () => {
    const { GET } = await import("@/app/api/blob/route");

    mockGetSession.mockResolvedValueOnce(null);
    const unauthRes = await GET(
      new NextRequest("http://localhost/api/blob?pathname=menu-items%2Fdish.jpg"),
    );
    expect(unauthRes.status).toBe(401);

    for (const role of ["restaurantFrontDesk", "waiterWaitress", "kitchen", "staff", "restaurantManager"]) {
      mockGetSession.mockResolvedValueOnce({ id: "u1", role });
      const res = await GET(
        new NextRequest("http://localhost/api/blob?pathname=menu-items%2Fdish.jpg"),
      );
      expect(res.status).toBe(200);
      expect(res.headers.get("cache-control")).toContain("private");
      expect(res.headers.get("vary")).toBe("Cookie");
    }

    for (const role of ["restaurantFrontDesk", "waiterWaitress"]) {
      mockGetSession.mockResolvedValueOnce({ id: "u2", role });
      const invRes = await GET(
        new NextRequest("http://localhost/api/blob?pathname=inventory-evidence%2Fproof.jpg"),
      );
      expect(invRes.status).toBe(403);
    }

    mockGetSession.mockResolvedValueOnce({ id: "u1", role: "admin" });
    const badPathRes = await GET(
      new NextRequest("http://localhost/api/blob?pathname=menu-items%2F..%2Fsecret.txt"),
    );
    expect(badPathRes.status).toBe(400);
  });

  it("validates Blob store URLs and falls back cleanly on MenuItemImage load errors", () => {
    expect(isOptimizableMenuImageUrl("/api/blob?pathname=menu-items%2Fdish.jpg")).toBe(false);
    expect(isOptimizableMenuImageUrl("https://store123.public.blob.vercel-storage.com/menu-items/a.jpg")).toBe(true);
    expect(isOptimizableMenuImageUrl("https://images.unsplash.com/photo-123")).toBe(true);
    expect(isOptimizableMenuImageUrl("https://encrypted-tbn0.gstatic.com/images?q=tbn:123")).toBe(false);

    const { container } = render(
      <MenuItemImage
        src="/api/blob?pathname=menu-items%2Fdish.jpg"
        alt="Jollof Rice"
        sizes="50vw"
        grayscale
      />,
    );

    const img = screen.getByAltText("Jollof Rice");
    expect(img).toHaveAttribute("data-unoptimized", "true");
    expect(img.parentElement?.className).toContain("relative");
    expect(img.parentElement?.className).toContain("h-full");
    expect(img.parentElement?.className).toContain("grayscale");

    fireEvent.error(img);
    expect(screen.queryByAltText("Jollof Rice")).not.toBeInTheDocument();
    expect(container.querySelector("svg")).toBeInTheDocument();
  });
});
