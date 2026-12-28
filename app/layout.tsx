import type React from "react";
import { Suspense } from "react";
import type { Metadata, Viewport } from "next";
import { Atkinson_Hyperlegible } from "next/font/google";
import "./globals.css";

const atkinsonHyperlegible = Atkinson_Hyperlegible({
  subsets: ["latin"],
  weight: ["400", "700"],
  variable: "--font-sans",
  display: "swap",
  fallback: ["system-ui", "-apple-system", "Segoe UI", "sans-serif"],
});
import { ThemeProvider } from "@/components/theme-provider";
import { ThemeController } from "@/components/theme/theme-controller";
import { SettingsProvider } from "@/components/settings-provider";
import { IntegrationProvider } from "@/components/integration-provider";
import { ReceiptSettingsProvider } from "@/components/receipt-settings-provider";
import { Toaster } from "@/components/ui/toaster";
import { AuthProvider } from "@/components/auth-provider";
import ErrorBoundary from "@/components/error-boundary";
import { GlobalErrorHandler } from "@/components/global-error-handler";
import { DomSanitizer } from "@/components/dom-sanitizer";
import { LoadingProvider } from "@/components/loading-provider";
import { ServiceWorkerRegister } from "@/components/service-worker-register";
import { RouteRuntime } from "@/components/route-runtime";
import { SpeedInsights } from "@vercel/speed-insights/next";
const appBuild = process.env.VERCEL_GIT_COMMIT_SHA || process.env.VERCEL_DEPLOYMENT_ID || process.env.VERCEL_URL || "development";

// Defensive check for broken localStorage in SSR environment
if (
  typeof global !== "undefined" &&
  typeof (globalThis as unknown as { localStorage?: unknown }).localStorage !==
    "undefined" &&
  typeof (
    (globalThis as unknown as { localStorage?: { getItem?: unknown } })
      .localStorage?.getItem
  ) !== "function"
) {
  try {
    // If localStorage is defined but broken (no getItem), remove it so libraries
    // like next-themes fall back to safe behavior instead of crashing.
    delete (globalThis as unknown as { localStorage?: unknown }).localStorage;
  } catch (e) {
    console.warn("Failed to patch broken localStorage:", e);
  }
}

export const metadata: Metadata = {
  title: {
    default: "Kumbisaly Heritage Hotel & Restaurant",
    template: "%s | Kumbisaly Heritage Hotel & Restaurant",
  },
  manifest: "/manifest.webmanifest",
  description: "Hotel, restaurant POS, inventory, finance, and operations management for Kumbisaly Heritage Hotel & Restaurant.",
  icons: {
    icon: [{ url: "/favicon.ico", type: "image/png" }],
    apple: [{ url: "/favicon.ico", type: "image/png" }],
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  maximumScale: 5,
  userScalable: true,
  viewportFit: "cover",
  themeColor: "#f97316",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="en"
      translate="no"
      suppressHydrationWarning
      className={`${atkinsonHyperlegible.variable} bg-background`}
      data-app-build={appBuild}
    >
      <head>
        <link rel="icon" href="/favicon.ico" type="image/png" />
        <link rel="apple-touch-icon" href="/favicon.ico" type="image/png" />
        <script
          dangerouslySetInnerHTML={{
            __html: `
              (function() {
                try {
                  var scale = localStorage.getItem('kumbi_text_scale');
                  if (scale === 'lg' || scale === 'xl') {
                    document.documentElement.setAttribute('data-text-scale', scale);
                  }
                  var purgeForeignNodes = function() {
                    var els = document.querySelectorAll('h1, h2, h3, h4, p, body > div, html > div');
                    for (var i = 0; i < els.length; i++) {
                      var node = els[i];
                      if (!node || node === document.body || node === document.documentElement) continue;
                      if (node.id === 'kumbi-app-root' || (node.closest && node.closest('[role="dialog"], [role="alert"], [role="alertdialog"]'))) continue;
                      var txt = node.textContent || '';
                      if (txt.indexOf('The web app you have attempted to reach has blocked your access') !== -1 || txt.indexOf('Error 403 - Forbidden') !== -1) {
                        if (!node.querySelector || !node.querySelector('form, input, button, main, header')) {
                          node.remove();
                        }
                      }
                    }
                  };
                  if (document.readyState === 'loading') {
                    document.addEventListener('DOMContentLoaded', purgeForeignNodes);
                  } else {
                    purgeForeignNodes();
                  }
                } catch(e) {}
              })();
            `,
          }}
        />
      </head>
      <body className="font-sans antialiased bg-background text-foreground min-h-screen relative text-[15px] sm:text-base leading-relaxed" suppressHydrationWarning data-kumbi-shell="body">
        <DomSanitizer />
        <div id="kumbi-app-root" data-kumbi-app="root" className="min-h-screen w-full">
        <AuthProvider>
          <GlobalErrorHandler />
          <ServiceWorkerRegister />
          <ThemeProvider
            attribute="class"
            defaultTheme="system"
            enableSystem
            disableTransitionOnChange
          >
            <ThemeController />
            <Suspense fallback={<></>}>
              <LoadingProvider>
                <SettingsProvider>
                  <IntegrationProvider>
                    <ReceiptSettingsProvider>
                      <ErrorBoundary>
                        <RouteRuntime>{children}</RouteRuntime>
                        <Toaster />
                        {process.env.VERCEL === "1" ? <SpeedInsights /> : null}
                      </ErrorBoundary>
                    </ReceiptSettingsProvider>
                  </IntegrationProvider>
                </SettingsProvider>
              </LoadingProvider>
            </Suspense>
          </ThemeProvider>
        </AuthProvider>
        </div>
      </body>
    </html>
  );
}
