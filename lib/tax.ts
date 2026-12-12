import { query } from "@/lib/db";
import type { TaxConfiguration } from "@/lib/settings";
import { defaultTaxConfiguration } from "@/lib/tax-calc";

export {
  defaultTaxConfiguration,
  calculateTaxes,
  roundMoney,
  type TaxBreakdown,
  type TaxCalculationResult,
} from "@/lib/tax-calc";

export async function getTaxConfiguration(): Promise<TaxConfiguration> {
  try {
    const result = await query<{ data: { system?: { taxConfiguration?: Partial<TaxConfiguration> } } }>(
      "SELECT data FROM settings WHERE id = 1 LIMIT 1",
    );
    const configured = result.rows[0]?.data?.system?.taxConfiguration;
    const merged: TaxConfiguration = { ...defaultTaxConfiguration, ...(configured || {}) };

    // Migrate previous built-in defaults when they were never customized
    if (
      configured &&
      configured.vatRate === 12.5 &&
      configured.nhilRate === 2.5 &&
      configured.getFundRate === 2.5 &&
      configured.covidLevyRate === 1
    ) {
      return { ...merged, vatRate: 15, covidLevyRate: 0 };
    }
    return merged;
  } catch {
    return defaultTaxConfiguration;
  }
}
