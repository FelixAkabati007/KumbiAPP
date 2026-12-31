export interface PrinterConfig {
  enabled: boolean;
  interfaceType: "tcp" | "serial" | "usb";
  ip?: string;
  port: string | number;
  baudRate: number;
  dataBits: number;
  stopBits: number;
  parity: string;
  paperWidth: number;
  printDensity: number;
  printSpeed: number;
  autoCut: boolean;
  soundEnabled: boolean;
  includeLogo: boolean;
  includeBarcode: boolean;
  includeFooter: boolean;
  fontSize: string;
  alignment: string;
  characterSet: string;
  footerText?: string;
  name?: string;
}

export interface TaxConfiguration {
  enabled: boolean;
  appliesToPos: boolean;
  appliesToRooms: boolean;
  appliesToEvents: boolean;
  appliesToGym?: boolean;
  tin?: string;
  graEVatRate?: number;
  vatRate: number;
  nhilRate: number;
  getFundRate: number;
  tourismLevyRate?: number;
  covidLevyRate: number;
  graEVatEnabled?: boolean;
  vatEnabled?: boolean;
  nhilEnabled?: boolean;
  getFundEnabled?: boolean;
  tourismLevyEnabled?: boolean;
  covidLevyEnabled?: boolean;
  pricingMode?: "inclusive" | "exclusive";
  levyDisplayMode?: "amount" | "percentage";
}

export interface AppSettings {
  /** Server-issued optimistic concurrency version. Never user-editable. */
  version?: number;
  theme: string;
  notifications: {
    orderAlerts: boolean;
    lowStockAlerts: boolean;
    paymentAlerts: boolean;
    soundEnabled: boolean;
    emailNotifications: boolean;
  };
  account: {
    restaurantName: string;
    ownerName: string;
    email: string;
    phone: string;
    address: string;
    logo: string;
  };
  businessName?: string;
  businessAddress?: string;
  businessPhone?: string;
  businessEmail?: string;
  system: {
    autoBackup: boolean;
    receiptPrinter: string;
    taxConfiguration: TaxConfiguration;
    currency: string;
    language: string;
    compactMode?: boolean;
    animations?: boolean;
    cashDrawer: {
      enabled: boolean;
      port: string;
      baudRate: number;
      autoOpen: boolean;
      requireConfirmation: boolean;
      soundEnabled: boolean;
    };
    barcodeScanner: {
      enabled: boolean;
      port: string;
      baudRate: number;
      dataBits: number;
      stopBits: number;
      parity: string;
      autoFocus: boolean;
      soundEnabled: boolean;
      vibrationEnabled: boolean;
      suffix: string;
      prefix: string;
      timeout: number;
    };
    thermalPrinter: PrinterConfig;
    secondaryPrinter?: PrinterConfig;
    refunds: {
      enabled: boolean;
      maxManagerRefund: number;
      requireApproval: boolean;
      approvalThreshold: number;
      allowedPaymentMethods: string[];
      autoApproveSmallAmounts: boolean;
      smallAmountThreshold: number;
      timeLimit: number;
      hotelCancellationWindowMinutes: number;
      partialRefunds: boolean;
      restockingFee: number;
    };
  };
  security: {
    requireLogin: boolean;
    sessionTimeout: number;
    twoFactorAuth: boolean;
  };
}

const defaultSettings: AppSettings = {
  theme: "system",
  notifications: {
    orderAlerts: true,
    lowStockAlerts: true,
    paymentAlerts: true,
    soundEnabled: true,
    emailNotifications: false,
  },
  account: {
    restaurantName: "Kumbisaly Heritage Restaurant",
    ownerName: "",
    email: "",
    phone: "",
    address: "Offinso - Abofour, Ashanti, Ghana.",
    logo: "",
  },
  businessName: "",
  businessAddress: "Offinso - Abofour, Ashanti, Ghana.",
  businessPhone: "0535975442",
  businessEmail: "info.kumbisalyheritagehotel@gmail.com",
  system: {
    autoBackup: true,
  receiptPrinter: "Thermal Printer",
  taxConfiguration: {
      enabled: true,
      appliesToPos: true,
      appliesToRooms: true,
      appliesToEvents: true,
      tin: "C0029384756",
      graEVatRate: 0,
      vatRate: 15,
      nhilRate: 2.5,
      getFundRate: 2.5,
      tourismLevyRate: 1.0,
      covidLevyRate: 0,
      graEVatEnabled: true,
      vatEnabled: true,
      nhilEnabled: true,
      getFundEnabled: true,
      tourismLevyEnabled: true,
      covidLevyEnabled: false,
      pricingMode: "exclusive",
      levyDisplayMode: "amount",
  },
    currency: "GHS",
    language: "en",
    compactMode: false,
    animations: true,
    cashDrawer: {
      enabled: false,
      port: "printer-kick",
      baudRate: 9600,
      autoOpen: true,
      requireConfirmation: false,
      soundEnabled: true,
    },
    barcodeScanner: {
      enabled: false,
      port: "COM2",
      baudRate: 9600,
      dataBits: 8,
      stopBits: 1,
      parity: "none",
      autoFocus: true,
      soundEnabled: true,
      vibrationEnabled: false,
      suffix: "\r\n",
      prefix: "",
      timeout: 1000,
    },
    thermalPrinter: {
      enabled: false,
      interfaceType: "tcp",
      ip: "192.168.1.200",
      port: 9100,
      baudRate: 9600,
      dataBits: 8,
      stopBits: 1,
      parity: "none",
      paperWidth: 80,
      printDensity: 8,
      printSpeed: 10,
      autoCut: true,
      soundEnabled: true,
      includeLogo: true,
      includeBarcode: true,
      includeFooter: true,
      fontSize: "12",
      alignment: "center",
      characterSet: "1252",
      footerText: "",
      name: "XP-80T",
    },
    secondaryPrinter: {
      enabled: false,
      interfaceType: "tcp",
      ip: "192.168.1.201",
      port: 9100,
      baudRate: 9600,
      dataBits: 8,
      stopBits: 1,
      parity: "none",
      paperWidth: 58,
      printDensity: 8,
      printSpeed: 10,
      autoCut: true,
      soundEnabled: true,
      includeLogo: true,
      includeBarcode: true,
      includeFooter: true,
      fontSize: "12",
      alignment: "center",
      characterSet: "1252",
      footerText: "",
      name: "Kitchen Printer",
    },
    refunds: {
      enabled: true,
      maxManagerRefund: 200,
      requireApproval: true,
      approvalThreshold: 500,
      allowedPaymentMethods: ["cash", "card", "mobile"],
      autoApproveSmallAmounts: true,
      smallAmountThreshold: 50,
      timeLimit: 24,
      hotelCancellationWindowMinutes: 30,
      partialRefunds: true,
      restockingFee: 0,
    },
  },
  security: {
    requireLogin: true,
    sessionTimeout: 30,
    twoFactorAuth: false,
  },
};

// Helper to fetch public brand metadata (logo, restaurant name, contact) for unauthenticated surfaces
export async function fetchPublicBrand(): Promise<Partial<AppSettings["account"]> | null> {
  if (typeof window === "undefined") return null;
  try {
    const res = await fetch("/api/public/brand");
    if (res.ok) {
      const brand = await res.json();
      if (brand && typeof brand === "object") {
        if (brand.logo) {
          try {
            localStorage.setItem("kumbi_cached_logo", brand.logo);
            localStorage.setItem("kumbi_brand_updated_at", String(Date.now()));
          } catch {
            // ignore localStorage quota/errors
          }
        }
        return {
          restaurantName: brand.restaurantName || "Kumbisaly Heritage Restaurant",
          ownerName: brand.ownerName || "",
          email: brand.email || "",
          phone: brand.phone || "",
          address: brand.address || "Offinso - Abofour, Ashanti, Ghana.",
          logo: brand.logo || "",
        };
      }
    }
  } catch {
    // ignore network errors
  }
  return null;
}

let pendingSettingsFetch: Promise<AppSettings> | null = null;

// Async function to fetch settings from API (deduplicated across simultaneous mount callers)
export async function fetchSettings(): Promise<AppSettings> {
  if (typeof window === "undefined") return defaultSettings;
  if (pendingSettingsFetch) return pendingSettingsFetch;

  pendingSettingsFetch = (async () => {
    try {
      const res = await fetch("/api/v1/settings");
      if (!res.ok) {
        if (res.status === 404 || res.status === 401 || res.status === 403) {
          // Fallback to public brand endpoint when unauthenticated (e.g. login, sign-up pages)
          const publicBrand = await fetchPublicBrand();
          const base = getSettings();
          if (publicBrand) {
            return {
              ...base,
              account: { ...base.account, ...publicBrand },
            };
          }
          return base;
        }
        throw new Error(`Failed to fetch settings: ${res.statusText}`);
      }
      const data = await res.json();
      if (Object.keys(data).length === 0) return getSettings();

    // Cache updated brand logo in localStorage for instant cold-starts and cross-tab sync
    if (data.account?.logo && typeof window !== "undefined") {
      try {
        localStorage.setItem("kumbi_cached_logo", data.account.logo);
      } catch {
        // ignore
      }
    }

    // Deep merge with default settings to ensure all fields exist
    return {
      ...defaultSettings,
      ...data,
      notifications: {
        ...defaultSettings.notifications,
        ...(data.notifications || {}),
      },
      account: { ...defaultSettings.account, ...(data.account || {}) },
      system: {
        ...defaultSettings.system,
        ...(data.system || {}),
        cashDrawer: {
          ...defaultSettings.system.cashDrawer,
          ...(data.system?.cashDrawer || {}),
        },
        barcodeScanner: {
          ...defaultSettings.system.barcodeScanner,
          ...(data.system?.barcodeScanner || {}),
        },
        thermalPrinter: {
          ...defaultSettings.system.thermalPrinter,
          ...(data.system?.thermalPrinter || {}),
        },
        secondaryPrinter: data.system?.secondaryPrinter
          ? { ...defaultSettings.system.secondaryPrinter, ...data.system.secondaryPrinter }
          : defaultSettings.system.secondaryPrinter,
        refunds: {
          ...defaultSettings.system.refunds,
          ...(data.system?.refunds || {}),
        },
      },
    };
  } catch {
    // Public surfaces can render before the authenticated settings API is available.
    const publicBrand = await fetchPublicBrand();
    const base = getSettings();
    if (publicBrand) {
      return {
        ...base,
        account: { ...base.account, ...publicBrand },
      };
    }
    return base;
  } finally {
    pendingSettingsFetch = null;
  }
  })();

  return pendingSettingsFetch;
}

// Kept for synchronous compatibility during migration, but prefers API if possible
export function getSettings(useDefaults = false): AppSettings {
  if (useDefaults) return defaultSettings;
  if (typeof window !== "undefined") {
    try {
      const cachedLogo = localStorage.getItem("kumbi_cached_logo");
      if (cachedLogo) {
        return {
          ...defaultSettings,
          account: {
            ...defaultSettings.account,
            logo: cachedLogo,
          },
        };
      }
    } catch {
      // ignore
    }
  }
  return defaultSettings;
}

export async function saveSettings(settings: AppSettings): Promise<{ success: true; version?: number }> {
  const { version, ...persistedSettings } = settings;
  const response = await fetch("/api/v1/settings", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...persistedSettings, expectedVersion: version }),
  });

  if (!response.ok) {
    const payload = await response.json().catch(() => null);
    throw new Error(payload?.error || `Failed to save settings (${response.status})`);
  }

  const payload = await response.json().catch(() => ({}));

  if (typeof window !== "undefined") {
    try {
      localStorage.setItem("kumbi_brand_updated_at", String(Date.now()));
      if (settings.account?.logo) {
        localStorage.setItem("kumbi_cached_logo", settings.account.logo);
      }
      window.dispatchEvent(new CustomEvent("settingsUpdated", { detail: settings }));
    } catch {
      // ignore storage errors
    }
  }

  return { success: true, version: payload.version };
}

export function getCurrentLogo(): string {
  if (typeof window !== "undefined") {
    try {
      const cached = localStorage.getItem("kumbi_cached_logo");
      if (cached) return cached;
    } catch {
      // ignore
    }
  }
  return defaultSettings.account.logo || "";
}
