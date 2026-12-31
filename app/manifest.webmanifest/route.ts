import { NextResponse } from "next/server";

export async function GET() {
  const icon = "/favicon.ico";

  return NextResponse.json({
    name: "Kumbisaly Heritage Restaurant POS",
    short_name: "Kumbisaly POS",
    description: "Point of Sale, inventory, finance, and operations management for Kumbisaly Heritage Restaurant.",
    start_url: "/",
    display: "standalone",
    background_color: "#ffffff",
    theme_color: "#ffffff",
    icons: [
      { src: `${icon}?size=512`, sizes: "512x512", type: "image/png", purpose: "any" },
      { src: `${icon}?size=512`, sizes: "512x512", type: "image/png", purpose: "maskable" },
      { src: `${icon}?size=192`, sizes: "192x192", type: "image/png", purpose: "any" },
      { src: `${icon}?size=192`, sizes: "192x192", type: "image/png", purpose: "maskable" },
      { src: `${icon}?size=64`, sizes: "64x64", type: "image/png", purpose: "any" },
      { src: `${icon}?size=32`, sizes: "32x32", type: "image/png", purpose: "any" },
      { src: "/app-icon.png", sizes: "512x512", type: "image/png", purpose: "any" },
    ],
  }, {
    headers: {
      "Cache-Control": "public, max-age=3600, stale-while-revalidate=86400",
    },
  });
}
