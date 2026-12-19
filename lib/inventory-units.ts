export type InventoryDimension = "mass" | "volume" | "count" | "unknown";

export type InventoryUnitSuggestion = {
  value: string;
  label: string;
  kind: "automatic" | "yield";
};

// Canonical unit codes. Every recognized spelling (full word, plural, abbreviation) used
// anywhere in the app — inventory items, recipe ingredients, purchase packaging — must
// resolve to one of these via UNIT_ALIASES, or conversion/sync silently fails.
const FACTORS: Record<
  string,
  { dimension: InventoryDimension; toBase: number }
> = {
  mg: { dimension: "mass", toBase: 0.001 },
  g: { dimension: "mass", toBase: 1 },
  kg: { dimension: "mass", toBase: 1000 },
  oz: { dimension: "mass", toBase: 28.349523125 },
  lb: { dimension: "mass", toBase: 453.59237 },
  ml: { dimension: "volume", toBase: 1 },
  cl: { dimension: "volume", toBase: 10 },
  l: { dimension: "volume", toBase: 1000 },
  fl_oz: { dimension: "volume", toBase: 29.5735295625 },
  shot: { dimension: "volume", toBase: 44.36029434375 }, // 1.5 US fluid ounces (standard bar shot / miniature mug)
  pt: { dimension: "volume", toBase: 473.176473 },
  qt: { dimension: "volume", toBase: 946.352946 },
  gal: { dimension: "volume", toBase: 3785.411784 },
  unit: { dimension: "count", toBase: 1 },
};

// Maps real-world unit spellings (as stored on inventory items, recipe ingredients, and
// purchase packaging) to a canonical FACTORS key. Discrete packaging units (bags, boxes,
// rolls, trays, pieces, etc.) are countable and map to "unit" — they cannot be converted
// to mass/volume since each one may contain a different amount of product.
const CHEF_UNIT_ALIASES: Record<string, string> = {
  slice: "slice",
  slices: "slice",
  ladle: "ladle",
  ladles: "ladle",
  scoop: "scoop",
  scoops: "scoop",
  pinch: "pinch",
  pinches: "pinch",
  dash: "pinch",
  dashes: "pinch",
  tsp: "tsp",
  teaspoon: "tsp",
  teaspoons: "tsp",
  tbsp: "tbsp",
  tablespoon: "tbsp",
  tablespoons: "tbsp",
};

const CHEF_UNIT_LABELS: Record<string, string> = {
  slice: "Slice",
  ladle: "Ladle",
  scoop: "Scoop",
  pinch: "Pinch",
  tsp: "Teaspoon",
  tbsp: "Tablespoon",
};

const UNIT_ALIASES: Record<string, keyof typeof FACTORS> = {
  mg: "mg",
  milligram: "mg",
  milligrams: "mg",
  milligramme: "mg",
  milligrammes: "mg",
  g: "g",
  gram: "g",
  grams: "g",
  gramme: "g",
  grammes: "g",
  "gram (g)": "g",
  "grams (g)": "g",
  "grams (solid)": "g",
  "millilitres (liquid)": "ml",
  "milliliters (liquid)": "ml",
  "units (countable)": "unit",
  kg: "kg",
  kilogram: "kg",
  kilograms: "kg",
  kilo: "kg",
  kilos: "kg",
  oz: "oz",
  ounce: "oz",
  ounces: "oz",
  lb: "lb",
  lbs: "lb",
  pound: "lb",
  pounds: "lb",
  ml: "ml",
  millilitre: "ml",
  millilitres: "ml",
  milliliter: "ml",
  milliliters: "ml",
  l: "l",
  litre: "l",
  litres: "l",
  liter: "l",
  liters: "l",
  fl_oz: "fl_oz",
  "fl oz": "fl_oz",
  "fluid ounce": "fl_oz",
  "fluid ounces": "fl_oz",
  cl: "cl",
  centilitre: "cl",
  centilitres: "cl",
  centiliter: "cl",
  centiliters: "cl",
  shot: "shot",
  shots: "shot",
  tot: "shot",
  tots: "shot",
  "shot glass": "shot",
  "miniature mug": "shot",
  "beer mug shot": "shot",
  pt: "pt",
  pint: "pt",
  pints: "pt",
  qt: "qt",
  quart: "qt",
  quarts: "qt",
  gal: "gal",
  gallon: "gal",
  gallons: "gal",
  unit: "unit",
  units: "unit",
  piece: "unit",
  pieces: "unit",
  each: "unit",
  ea: "unit",
  ct: "unit",
  count: "unit",
  counts: "unit",
  pc: "unit",
  pcs: "unit",
  item: "unit",
  items: "unit",
  bag: "unit",
  bags: "unit",
  box: "unit",
  boxes: "unit",
  roll: "unit",
  rolls: "unit",
  tray: "unit",
  trays: "unit",
  pack: "unit",
  packs: "unit",
  pallet: "unit",
  pallets: "unit",
  can: "unit",
  cans: "unit",
  bottle: "unit",
  bottles: "unit",
  sack: "unit",
  sacks: "unit",
  crate: "unit",
  crates: "unit",
  carton: "unit",
  cartons: "unit",
  case: "unit",
  cases: "unit",
  cs: "unit",
  pk: "unit",
  bx: "unit",
  bg: "unit",
  flat: "unit",
  flats: "unit",
  tub: "unit",
  tubs: "unit",
  pail: "unit",
  pails: "unit",
  drum: "unit",
  drums: "unit",
  bbl: "unit",
  barrel: "unit",
  barrels: "unit",
  sleeve: "unit",
  sleeves: "unit",
  btl: "unit",
  tin: "unit",
  tins: "unit",
  dz: "unit",
  dozen: "unit",
  dozens: "unit",
  bulb: "unit",
  bulbs: "unit",
  clove: "unit",
  cloves: "unit",
  knob: "unit",
  knobs: "unit",
  bunch: "unit",
  bunches: "unit",
  head: "unit",
  heads: "unit",
  leaf: "unit",
  leaves: "unit",
  root: "unit",
  roots: "unit",
  c: "unit",
  cup: "unit",
  cups: "unit",
  portion: "unit",
  portions: "unit",
  serving: "unit",
  servings: "unit",
  sachet: "unit",
  sachets: "unit",
  jar: "unit",
  jars: "unit",
  bowl: "unit",
  bowls: "unit",
  yield_percent: "unit",
};

export interface RecipeDeductionOptions {
  chefYieldPerStockUnit?: number | null;
  yieldFactor?: number | null;
  conversionRatio?: number | null;
  densityGPerMl?: number | null;
  containerUnit?: string | null;
  quantityPerContainer?: number | null;
}

export interface PurchaseToStockOptions {
  containerUnit?: string | null;
  quantityPerContainer?: number | null;
  densityGPerMl?: number | null;
  uomRule?: {
    purchaseUnit?: string | null;
    baseUnit?: string | null;
    conversionFactorToBase?: number | null;
    yieldFactor?: number | null;
  } | null;
}

const COUNT_LABEL_SINGULARS: Record<string, string> = {
  unit: "unit",
  units: "unit",
  "units (countable)": "unit",
  each: "unit",
  ea: "unit",
  ct: "unit",
  count: "unit",
  counts: "unit",
  pc: "unit",
  pcs: "unit",
  piece: "unit",
  pieces: "unit",
  item: "unit",
  items: "unit",
  crate: "crate",
  crates: "crate",
  carton: "carton",
  cartons: "carton",
  case: "case",
  cases: "case",
  cs: "case",
  pack: "pack",
  packs: "pack",
  pk: "pack",
  box: "box",
  boxes: "box",
  bx: "box",
  bag: "bag",
  bags: "bag",
  bg: "bag",
  tray: "tray",
  trays: "tray",
  sack: "sack",
  sacks: "sack",
  bottle: "bottle",
  bottles: "bottle",
  btl: "bottle",
  can: "can",
  cans: "can",
  tin: "tin",
  tins: "tin",
  jar: "jar",
  jars: "jar",
  tub: "tub",
  tubs: "tub",
  pail: "pail",
  pails: "pail",
  drum: "drum",
  drums: "drum",
  bbl: "barrel",
  barrel: "barrel",
  barrels: "barrel",
  pallet: "pallet",
  pallets: "pallet",
  flat: "flat",
  flats: "flat",
  sleeve: "sleeve",
  sleeves: "sleeve",
  dz: "dozen",
  dozen: "dozen",
  dozens: "dozen",
  bulb: "bulb",
  bulbs: "bulb",
  clove: "clove",
  cloves: "clove",
  knob: "knob",
  knobs: "knob",
  bunch: "bunch",
  bunches: "bunch",
  head: "head",
  heads: "head",
  leaf: "leaf",
  leaves: "leaf",
  root: "root",
  roots: "root",
  c: "cup",
  cup: "cup",
  cups: "cup",
  portion: "portion",
  portions: "portion",
  serving: "serving",
  servings: "serving",
  sachet: "sachet",
  sachets: "sachet",
  bowl: "bowl",
  bowls: "bowl",
  roll: "roll",
  rolls: "roll",
};

const BULK_CONTAINER_LABELS = new Set([
  "crate",
  "carton",
  "case",
  "pack",
  "box",
  "bag",
  "tray",
  "sack",
  "tub",
  "pail",
  "drum",
  "barrel",
  "pallet",
  "flat",
  "sleeve",
  "dozen",
]);

function normalizeUnitText(unit?: string | null) {
  return String(unit || "")
    .trim()
    .toLowerCase()
    .replace(/\s*\([^)]*\)\s*$/, "");
}

export function normalizeCountLabel(unit?: string | null): string | null {
  const normalized = normalizeUnitText(unit);
  if (!normalized) return null;
  if (normalized in COUNT_LABEL_SINGULARS) return COUNT_LABEL_SINGULARS[normalized];
  if (normalized in CHEF_UNIT_ALIASES) return CHEF_UNIT_ALIASES[normalized];
  return normalized in UNIT_ALIASES ? String(UNIT_ALIASES[normalized]) : normalized;
}

export function isBulkContainerUnit(unit?: string | null): boolean {
  const label = normalizeCountLabel(unit);
  return Boolean(label && BULK_CONTAINER_LABELS.has(label));
}

function toPositiveFiniteNumber(value: unknown): number | null {
  if (value === undefined || value === null || value === "") return null;
  const num = Number(value);
  return Number.isFinite(num) && num > 0 ? num : null;
}

function resolveChefUnitKey(unit?: string | null): string | null {
  return CHEF_UNIT_ALIASES[normalizeUnitText(unit)] ?? null;
}

function resolveUnitKey(unit?: string | null): keyof typeof FACTORS | null {
  const normalized = normalizeUnitText(unit);
  return UNIT_ALIASES[normalized] ?? (normalized in FACTORS ? (normalized as keyof typeof FACTORS) : null);
}

export function getCompatibleRecipeUnits(purchaseUnit?: string | null): InventoryUnitSuggestion[] {
  const dimension = getInventoryUnitDimension(purchaseUnit);
  const automatic = dimension === "mass"
    ? ["g", "kg", "oz", "lb"]
    : dimension === "volume"
      ? ["ml", "cl", "l", "fl_oz", "shot", "qt", "gal"]
      : dimension === "count"
        ? ["unit"]
        : [];
  const automaticSuggestions = automatic.map((value) => ({ value, label: getInventoryUnitLabel(value), kind: "automatic" as const }));
  const yieldSuggestions = Object.entries(CHEF_UNIT_LABELS).map(([value, label]) => ({ value, label, kind: "yield" as const }));
  return [...automaticSuggestions, ...yieldSuggestions];
}

export function requiresChefYield(purchaseUnit?: string | null, recipeUnit?: string | null) {
  return Boolean(resolveChefUnitKey(recipeUnit)) || getInventoryUnitDimension(purchaseUnit) !== getInventoryUnitDimension(recipeUnit);
}

export function getInventoryUnitDimension(
  unit?: string | null,
): InventoryDimension {
  const chefKey = resolveChefUnitKey(unit);
  if (chefKey) return "count";
  const key = resolveUnitKey(unit);
  return key ? FACTORS[key].dimension : "unknown";
}

export function getInventoryDeductionQuantity(
  quantity: number,
  fromUnit?: string | null,
  toUnit?: string | null,
  densityGPerMl?: number | null,
): number | null {
  const fromKey = resolveUnitKey(fromUnit);
  const toKey = resolveUnitKey(toUnit);
  const from = fromKey ? FACTORS[fromKey] : undefined;
  const to = toKey ? FACTORS[toKey] : undefined;
  if (!from || !to || !Number.isFinite(quantity) || quantity < 0) return null;
  if (from.dimension === to.dimension)
    return (quantity * from.toBase) / to.toBase;
  // Countable units (bags, boxes, pieces, etc.) cannot convert to mass/volume: each unit
  // may contain a different amount of product, so there is no safe conversion factor.
  if (from.dimension === "count" || to.dimension === "count") return null;
  if (
    densityGPerMl &&
    densityGPerMl > 0 &&
    from.dimension === "mass" &&
    to.dimension === "volume"
  )
    return (quantity * from.toBase) / densityGPerMl / to.toBase;
  if (
    densityGPerMl &&
    densityGPerMl > 0 &&
    from.dimension === "volume" &&
    to.dimension === "mass"
  )
    return (quantity * from.toBase * densityGPerMl) / to.toBase;
  return null;
}

export function getMigratedBaseQuantity(quantity: number, conversionFactorToBase: number) {
  if (!Number.isFinite(quantity) || quantity < 0) {
    throw new Error("Quantity must be a non-negative number");
  }
  if (!Number.isFinite(conversionFactorToBase) || conversionFactorToBase <= 0) {
    throw new Error("Conversion factor must be greater than zero");
  }
  return quantity * conversionFactorToBase;
}

export function getRecipeDeductionQuantity(
  quantity: number,
  recipeUnit?: string | null,
  stockUnit?: string | null,
  ratioOrOptions?: number | RecipeDeductionOptions | null,
  densityGPerMl?: number | null,
): number | null {
  if (!Number.isFinite(quantity) || quantity < 0) return null;
  if (quantity === 0) return 0;

  const isOptionsObj = typeof ratioOrOptions === "object" && ratioOrOptions !== null;
  const options: RecipeDeductionOptions = isOptionsObj
    ? ratioOrOptions
    : { conversionRatio: ratioOrOptions ?? null, densityGPerMl: densityGPerMl ?? null };

  const chefYield = toPositiveFiniteNumber(options.chefYieldPerStockUnit);
  const explicitYieldFactor = toPositiveFiniteNumber(options.yieldFactor);
  const legacyRatio = toPositiveFiniteNumber(options.conversionRatio);
  const effectiveDensity = toPositiveFiniteNumber(options.densityGPerMl ?? densityGPerMl);
  const containerLabel = normalizeCountLabel(options.containerUnit);
  const qtyPerContainer = toPositiveFiniteNumber(options.quantityPerContainer);

  const applyYieldLoss = (qty: number): number => {
    if (explicitYieldFactor !== null && explicitYieldFactor > 0 && explicitYieldFactor < 1) {
      return qty / explicitYieldFactor;
    }
    if (!isOptionsObj && legacyRatio !== null && legacyRatio > 0 && legacyRatio < 1) {
      return qty / legacyRatio;
    }
    return qty;
  };

  const normalizedRecipe = normalizeUnitText(recipeUnit);
  const recipeKey = resolveUnitKey(recipeUnit);
  const stockKey = resolveUnitKey(stockUnit);
  const chefRecipeKey = resolveChefUnitKey(recipeUnit);
  const chefStockKey = resolveChefUnitKey(stockUnit);
  const stockDimRaw = getInventoryUnitDimension(stockUnit);

  // 1. Culinary spoon measures (tsp, tbsp): apply custom chef yield BEFORE expanding to ml when stocking by mass/count
  const isSpoon =
    normalizedRecipe === "tsp" ||
    normalizedRecipe === "teaspoon" ||
    normalizedRecipe === "teaspoons" ||
    normalizedRecipe === "tbsp" ||
    normalizedRecipe === "tablespoon" ||
    normalizedRecipe === "tablespoons";
  if (isSpoon && chefYield !== null && stockDimRaw !== "volume") {
    return applyYieldLoss(quantity / chefYield);
  }

  let effectiveQuantity = quantity;
  let effectiveRecipeUnit = recipeUnit;
  if (normalizedRecipe === "tsp" || normalizedRecipe === "teaspoon" || normalizedRecipe === "teaspoons") {
    effectiveQuantity = quantity * 4.92892;
    effectiveRecipeUnit = "ml";
  } else if (normalizedRecipe === "tbsp" || normalizedRecipe === "tablespoon" || normalizedRecipe === "tablespoons") {
    effectiveQuantity = quantity * 14.7868;
    effectiveRecipeUnit = "ml";
  }

  const recipeDim = getInventoryUnitDimension(effectiveRecipeUnit);
  const stockDim = getInventoryUnitDimension(stockUnit);

  // 2. Identical canonical unit key
  if (recipeKey && stockKey && recipeKey === stockKey) {
    if (recipeDim === "count" || stockDim === "count") {
      const recipeLabel = normalizeCountLabel(effectiveRecipeUnit);
      const stockLabel = normalizeCountLabel(stockUnit);
      const sameDiscreteUnit = Boolean(recipeLabel && stockLabel && recipeLabel === stockLabel);

      if (sameDiscreteUnit) {
        const directBase = chefYield !== null && chefYield !== 1 ? effectiveQuantity / chefYield : effectiveQuantity;
        return applyYieldLoss(directBase);
      }

      // Different discrete units:
      // 1) Recipe uses bulk container (e.g., "1 crate") while stock is counted in loose "units" -> MULTIPLY by qtyPerContainer
      if (
        containerLabel &&
        qtyPerContainer !== null &&
        containerLabel === recipeLabel &&
        stockLabel === "unit"
      ) {
        return applyYieldLoss(effectiveQuantity * qtyPerContainer);
      }
      // 2) Recipe uses loose "unit" while stock is counted in bulk containers ("crate") -> DIVIDE by qtyPerContainer
      const containerDivisor =
        containerLabel && stockLabel && containerLabel === stockLabel && recipeLabel === "unit"
          ? qtyPerContainer
          : null;
      const countDivisor =
        chefYield ??
        containerDivisor ??
        (!isOptionsObj ? legacyRatio : legacyRatio !== null && legacyRatio !== 1 ? legacyRatio : null);
      if (countDivisor !== null && countDivisor > 0) {
        return applyYieldLoss(effectiveQuantity / countDivisor);
      }
      if (isBulkContainerUnit(stockLabel) && !isBulkContainerUnit(recipeLabel) && qtyPerContainer === null) {
        // Legacy fallback when callers pass ratio = 1 or omit ratio for unconfigured container items
        if (!isOptionsObj && legacyRatio === 1) return effectiveQuantity;
        return null;
      }
      return applyYieldLoss(effectiveQuantity);
    }

    return applyYieldLoss(effectiveQuantity);
  }

  // 3. Same physical dimension (mass <-> mass, volume <-> volume)
  if (
    recipeDim !== "unknown" &&
    stockDim !== "unknown" &&
    recipeDim === stockDim &&
    recipeDim !== "count"
  ) {
    const standardDeduction = getInventoryDeductionQuantity(
      effectiveQuantity,
      effectiveRecipeUnit,
      stockUnit,
      effectiveDensity,
    );
    if (standardDeduction !== null) {
      return applyYieldLoss(standardDeduction);
    }
  }

  // 4. Cross physical dimension (mass <-> volume) with density
  if (
    ((recipeDim === "mass" && stockDim === "volume") ||
      (recipeDim === "volume" && stockDim === "mass")) &&
    effectiveDensity &&
    effectiveDensity > 0
  ) {
    const crossDeduction = getInventoryDeductionQuantity(
      effectiveQuantity,
      effectiveRecipeUnit,
      stockUnit,
      effectiveDensity,
    );
    if (crossDeduction !== null) {
      return applyYieldLoss(crossDeduction);
    }
  }

  // 5. Chef yield / portion units or cross-dimension discrete count conversions
  // Cross-dimension mass <-> volume without density is invalid unless an explicit chefYield is provided.
  // Never treat the DB default conversion_ratio = 1 as a valid cross-dimension ratio.
  const isCrossPhysical =
    (recipeDim === "mass" && stockDim === "volume") ||
    (recipeDim === "volume" && stockDim === "mass");
  if (isCrossPhysical && !chefYield) {
    return null;
  }

  const portionDivisor =
    chefYield ?? (legacyRatio !== null && legacyRatio !== 1 ? legacyRatio : null);
  if (portionDivisor !== null && portionDivisor > 0) {
    const recipeKnown = Boolean(recipeKey || chefRecipeKey);
    const stockKnown = Boolean(stockKey || chefStockKey);
    if (recipeKnown && stockKnown) {
      return applyYieldLoss(effectiveQuantity / portionDivisor);
    }
  }

  // 6. Direct fallback via getInventoryDeductionQuantity
  const directDeduction = getInventoryDeductionQuantity(
    effectiveQuantity,
    effectiveRecipeUnit,
    stockUnit,
    effectiveDensity,
  );
  if (directDeduction !== null) {
    return applyYieldLoss(directDeduction);
  }

  // 7. Last resort fallback with explicit divisor (never default 1 across mismatches)
  if (portionDivisor !== null && portionDivisor > 0) {
    return applyYieldLoss(effectiveQuantity / portionDivisor);
  }

  return null;
}

export function getPurchaseToStockQuantity(
  quantity: number,
  purchaseUnit?: string | null,
  stockUnit?: string | null,
  options?: PurchaseToStockOptions,
): number | null {
  if (!Number.isFinite(quantity) || quantity <= 0) return null;
  if (!purchaseUnit || !String(purchaseUnit).trim()) return quantity;
  if (!stockUnit || !String(stockUnit).trim()) return null;

  const purchaseLabel = normalizeCountLabel(purchaseUnit);
  const stockLabel = normalizeCountLabel(stockUnit);
  if (purchaseLabel && stockLabel && purchaseLabel === stockLabel) {
    return quantity;
  }

  const purchaseDim = getInventoryUnitDimension(purchaseUnit);
  const stockDim = getInventoryUnitDimension(stockUnit);
  const density = toPositiveFiniteNumber(options?.densityGPerMl);

  // Physical weight/volume purchases (e.g. lb -> kg, l -> ml, or g -> ml with density) ALWAYS convert via physics first
  if (
    purchaseDim !== "count" &&
    purchaseDim !== "unknown" &&
    stockDim !== "count" &&
    stockDim !== "unknown"
  ) {
    const physicsQty = getInventoryDeductionQuantity(quantity, purchaseUnit, stockUnit, density);
    if (physicsQty !== null) return physicsQty;
  }

  // Bulk container purchase -> stock items (e.g. 1 crate -> 24 units, 1 bottle -> 750 ml)
  const containerLabel = normalizeCountLabel(options?.containerUnit);
  const qtyPerContainer = toPositiveFiniteNumber(options?.quantityPerContainer);
  if (
    containerLabel &&
    purchaseLabel &&
    containerLabel === purchaseLabel &&
    containerLabel !== stockLabel &&
    qtyPerContainer !== null
  ) {
    return quantity * qtyPerContainer;
  }

  // Active UOM rule ONLY when rule's target base_unit actually matches this item's stored stockUnit
  const rule = options?.uomRule;
  if (rule) {
    const ruleBase = normalizeInventoryUnit(rule.baseUnit);
    const canonicalStock = normalizeInventoryUnit(stockUnit);
    const factor = toPositiveFiniteNumber(rule.conversionFactorToBase);
    const ruleYield = toPositiveFiniteNumber(rule.yieldFactor) ?? 1;
    if (ruleBase && canonicalStock && ruleBase === canonicalStock && factor !== null) {
      return quantity * factor * ruleYield;
    }
  }

  return getInventoryDeductionQuantity(quantity, purchaseUnit, stockUnit, density);
}

export function isInventoryBaseUnit(unit?: string | null): boolean {
  return ["g", "ml", "unit"].includes(resolveUnitKey(unit) || "");
}

export const INVENTORY_BASE_UNIT_OPTIONS = [
  { value: "g", label: "Grams (solid)" },
  { value: "ml", label: "Millilitres (liquid)" },
  { value: "unit", label: "Units (countable)" },
] as const;

export const INVENTORY_DENSITY_NOTE =
  "Density is required only when converting between mass and volume.";

export function normalizeToBase(
  quantity: number,
  unit?: string | null,
  baseUnit?: string | null,
  densityGPerMl?: number | null,
): number | null {
  return getInventoryDeductionQuantity(quantity, unit, baseUnit, densityGPerMl);
}

export function isInventoryUnit(unit?: string | null): boolean {
  return Boolean(resolveUnitKey(unit) || resolveChefUnitKey(unit));
}

export function validateInventoryNumber(
  value: unknown,
  label: string,
): string | null {
  if (value === undefined || value === null || value === "") return null;
  if (!Number.isFinite(Number(value)) || Number(value) < 0)
    return `${label} must be a non-negative number`;
  return null;
}

export function getInventoryUnitFactor(unit: string): number | null {
  const key = resolveUnitKey(unit);
  return key ? FACTORS[key].toBase : null;
}

export function getInventoryUnitBase(unit: string): InventoryDimension {
  return getInventoryUnitDimension(unit);
}

export function getInventoryBaseUnit(unit?: string | null): string | null {
  const dimension = getInventoryUnitDimension(unit);
  return dimension === "mass"
    ? "g"
    : dimension === "volume"
      ? "ml"
      : dimension === "count"
        ? "unit"
        : null;
}

export function getInventoryDisplayUnit(unit?: string | null): string {
  return unit || "units";
}

export function getInventoryConversion(
  quantity: number,
  fromUnit: string,
  toUnit: string,
  densityGPerMl?: number | null,
): number | null {
  return getInventoryDeductionQuantity(
    quantity,
    fromUnit,
    toUnit,
    densityGPerMl,
  );
}

export function canConvertInventoryUnits(
  fromUnit?: string | null,
  toUnit?: string | null,
  densityGPerMl?: number | null,
): boolean {
  return (
    getInventoryDeductionQuantity(1, fromUnit, toUnit, densityGPerMl) !== null
  );
}

export function getInventoryUnitPolicy(unit?: string | null) {
  const dimension = getInventoryUnitDimension(unit);
  return {
    dimension,
    canonicalBaseUnit: getInventoryBaseUnitForDimension(dimension),
    isKnown: dimension !== "unknown",
    isCanonicalBase: isInventoryBaseUnit(unit),
  };
}

export function getInventoryUnitCompatibilityError(
  recipeUnit?: string | null,
  stockUnit?: string | null,
  densityGPerMl?: number | null,
): string | null {
  if (!recipeUnit || !stockUnit)
    return "Both recipe and stock units are required";
  if (!isInventoryUnit(recipeUnit) || !isInventoryUnit(stockUnit)) {
    return `Unsupported unit conversion: ${recipeUnit} to ${stockUnit}`;
  }
  if (!canConvertInventoryUnits(recipeUnit, stockUnit, densityGPerMl)) {
    const recipe = getInventoryUnitDimension(recipeUnit);
    const stock = getInventoryUnitDimension(stockUnit);
    return `Cannot convert ${recipeUnit} (${recipe}) to ${stockUnit} (${stock}). Use units from the same measurement family or configure density for mass/volume conversions.`;
  }
  return null;
}

export function normalizeInventoryUnit(unit?: string | null): string | null {
  const key = resolveUnitKey(unit);
  if (key) return key;
  return resolveChefUnitKey(unit);
}

/**
 * Returns a safe SQL expression that applies the same canonical aliases used
 * by normalizeInventoryUnit() to a trusted column reference.
 */
export function getInventoryUnitSqlExpression(column: string): string {
  if (!/^[a-zA-Z_][a-zA-Z0-9_.]*$/.test(column)) {
    throw new Error("Invalid inventory unit column reference");
  }
  return `LOWER(CASE ${Object.entries(UNIT_ALIASES)
    .map(([alias, canonical]) => `WHEN LOWER(TRIM(${column})) = '${alias}' THEN '${canonical}'`)
    .join(" ")} ELSE TRIM(${column}) END)`;
}

export function getInventoryUnitLabel(unit?: string | null): string {
  const normalized = normalizeUnitText(unit);
  if (normalized in CHEF_UNIT_LABELS) return CHEF_UNIT_LABELS[normalized];
  const labels: Record<string, string> = {
    g: "Gram (g)", kg: "Kilogram (kg)", oz: "Ounce (oz)", lb: "Pound (lb)",
    ml: "Millilitre (ml)", cl: "Centilitre (cl)", l: "Litre (l)", fl_oz: "Fluid ounce (fl oz)", shot: "Shot / Tot (1.5 oz / 44 ml)", qt: "Quart (qt)", gal: "Gallon (gal)", unit: "Unit",
  };
  const canonical = normalizeInventoryUnit(unit);
  return (canonical && labels[canonical]) || unit || "units";
}

export function getInventoryUnitOptions() {
  return Object.keys(FACTORS);
}

export function getInventoryDimensionLabel(
  dimension: InventoryDimension,
): string {
  return dimension === "mass"
    ? "solid"
    : dimension === "volume"
      ? "liquid"
    : dimension === "count"
      ? "countable"
      : "unknown";
}

export function isCompatibleInventoryUnit(
  fromUnit?: string | null,
  toUnit?: string | null,
  densityGPerMl?: number | null,
): boolean {
  return canConvertInventoryUnits(fromUnit, toUnit, densityGPerMl);
}

export function getInventoryBaseUnitForDimension(
  dimension: InventoryDimension,
): string | null {
  return dimension === "mass"
    ? "g"
    : dimension === "volume"
      ? "ml"
      : dimension === "count"
        ? "unit"
        : null;
}

export function getInventoryQuantityInBase(
  quantity: number,
  unit?: string | null,
  densityGPerMl?: number | null,
): number | null {
  const base = getInventoryBaseUnit(unit);
  return base ? normalizeToBase(quantity, unit, base, densityGPerMl) : null;
}

export function formatInventoryQuantity(
  quantity: number,
  unit?: string | null,
): string {
  return `${Number(quantity.toFixed(3))} ${getInventoryDisplayUnit(unit)}`;
}

export function getInventoryUnitHelp(unit?: string | null): string {
  return `${getInventoryDimensionLabel(getInventoryUnitDimension(unit))} inventory`;
}

export function isCanonicalBaseUnit(unit?: string | null): boolean {
  return isInventoryBaseUnit(unit);
}

export function getDensityRequirement(
  fromUnit?: string | null,
  toUnit?: string | null,
): boolean {
  return (
    getInventoryUnitDimension(fromUnit) !== getInventoryUnitDimension(toUnit) &&
    getInventoryUnitDimension(fromUnit) !== "unknown" &&
    getInventoryUnitDimension(toUnit) !== "unknown"
  );
}

export function getCanonicalUnit(unit?: string | null): string | null {
  return getInventoryBaseUnit(unit);
}

export function getCanonicalQuantity(
  quantity: number,
  unit?: string | null,
  densityGPerMl?: number | null,
): number | null {
  return getInventoryQuantityInBase(quantity, unit, densityGPerMl);
}

export function getUnitConversionError(
  fromUnit?: string | null,
  toUnit?: string | null,
): string | null {
  return canConvertInventoryUnits(fromUnit, toUnit)
    ? null
    : `Cannot convert ${fromUnit || "unknown"} to ${toUnit || "unknown"} without density`;
}

export function getSupportedInventoryUnits(): string[] {
  return Object.keys(FACTORS);
}

export function getBaseUnitFor(unit?: string | null): string | null {
  return getInventoryBaseUnit(unit);
}

export function getUnitDimension(unit?: string | null): InventoryDimension {
  return getInventoryUnitDimension(unit);
}

export function convertInventoryQuantity(
  quantity: number,
  fromUnit?: string | null,
  toUnit?: string | null,
  densityGPerMl?: number | null,
): number | null {
  return getInventoryDeductionQuantity(
    quantity,
    fromUnit,
    toUnit,
    densityGPerMl,
  );
}

export function isSupportedInventoryUnit(unit?: string | null): boolean {
  return isInventoryUnit(unit);
}

export function getInventoryBaseUnits() {
  return INVENTORY_BASE_UNIT_OPTIONS;
}

export function getDensityGPerMl(value: unknown): number | null {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : null;
}

export function getCanonicalInventoryUnit(unit?: string | null): string | null {
  return getInventoryBaseUnit(unit);
}

export function getInventoryQuantityForUnit(
  quantity: number,
  fromUnit: string,
  toUnit: string,
  densityGPerMl?: number | null,
): number | null {
  return getInventoryDeductionQuantity(
    quantity,
    fromUnit,
    toUnit,
    densityGPerMl,
  );
}

export function getInventoryUnitDescription(unit?: string | null): string {
  return getInventoryUnitHelp(unit);
}

export function hasDensityForConversion(
  fromUnit?: string | null,
  toUnit?: string | null,
  densityGPerMl?: number | null,
): boolean {
  return (
    !getDensityRequirement(fromUnit, toUnit) ||
    Boolean(densityGPerMl && densityGPerMl > 0)
  );
}

export function convertToCanonicalUnit(
  quantity: number,
  unit?: string | null,
  densityGPerMl?: number | null,
): number | null {
  return getInventoryQuantityInBase(quantity, unit, densityGPerMl);
}

export function getCanonicalInventoryUnitLabel(unit?: string | null): string {
  return getInventoryUnitLabel(getInventoryBaseUnit(unit));
}

export function getInventoryUnitCategory(
  unit?: string | null,
): InventoryDimension {
  return getInventoryUnitDimension(unit);
}

export function getInventoryUnitConversion(
  quantity: number,
  fromUnit?: string | null,
  toUnit?: string | null,
  densityGPerMl?: number | null,
): number | null {
  return convertInventoryQuantity(quantity, fromUnit, toUnit, densityGPerMl);
}

export function getInventoryQuantityForBaseUnit(
  quantity: number,
  unit?: string | null,
  densityGPerMl?: number | null,
): number | null {
  return convertToCanonicalUnit(quantity, unit, densityGPerMl);
}

export function getInventoryBaseUnitLabel(unit?: string | null): string {
  return getInventoryUnitLabel(getInventoryBaseUnit(unit));
}

export function getInventoryUnitConversionError(
  fromUnit?: string | null,
  toUnit?: string | null,
  densityGPerMl?: number | null,
): string | null {
  return getInventoryDeductionQuantity(1, fromUnit, toUnit, densityGPerMl) ===
    null
    ? `Cannot safely convert ${fromUnit || "unknown"} to ${toUnit || "unknown"}`
    : null;
}

export function getInventoryUnitMeta(unit?: string | null) {
  return {
    unit: unit || null,
    dimension: getInventoryUnitDimension(unit),
    baseUnit: getInventoryBaseUnit(unit),
  };
}

export function getInventoryBaseUnitOptions() {
  return INVENTORY_BASE_UNIT_OPTIONS;
}

export function getInventoryDensityHelp(): string {
  return INVENTORY_DENSITY_NOTE;
}

export function isValidInventoryBaseUnit(unit?: string | null): boolean {
  return isInventoryBaseUnit(unit);
}

export function getInventoryUnitConversionFactor(
  unit?: string | null,
): number | null {
  return unit ? getInventoryUnitFactor(unit) : null;
}

export function getInventoryQuantityDifference(
  before: number,
  after: number,
): number {
  return after - before;
}

export function getInventoryUnitDimensionName(unit?: string | null): string {
  return getInventoryDimensionLabel(getInventoryUnitDimension(unit));
}

export function getInventoryCanonicalQuantity(
  quantity: number,
  unit?: string | null,
  densityGPerMl?: number | null,
): number | null {
  return getInventoryQuantityInBase(quantity, unit, densityGPerMl);
}

export function getInventoryCanonicalUnit(unit?: string | null): string | null {
  return getInventoryBaseUnit(unit);
}

export function getInventoryUnitSupportsDensity(unit?: string | null): boolean {
  return (
    getInventoryUnitDimension(unit) === "mass" ||
    getInventoryUnitDimension(unit) === "volume"
  );
}

export function getInventoryUnitPair(
  fromUnit?: string | null,
  toUnit?: string | null,
) {
  return {
    from: fromUnit || null,
    to: toUnit || null,
    compatible: canConvertInventoryUnits(fromUnit, toUnit),
  };
}

export function getInventorySyncDescription(unit?: string | null): string {
  return `Stored in ${getInventoryBaseUnit(unit) || unit || "units"}`;
}

export function getInventoryUnitConversionDescription(
  fromUnit?: string | null,
  toUnit?: string | null,
): string {
  return `${fromUnit || "unknown"} → ${toUnit || "unknown"}`;
}

export function getInventoryUnitDimensionForUnit(
  unit?: string | null,
): InventoryDimension {
  return getInventoryUnitDimension(unit);
}

export function getInventoryUnitConversionResult(
  quantity: number,
  fromUnit?: string | null,
  toUnit?: string | null,
  densityGPerMl?: number | null,
): number | null {
  return getInventoryDeductionQuantity(
    quantity,
    fromUnit,
    toUnit,
    densityGPerMl,
  );
}

export function getInventoryCanonicalQuantityForDisplay(
  quantity: number,
  unit?: string | null,
  densityGPerMl?: number | null,
): number | null {
  return getInventoryQuantityInBase(quantity, unit, densityGPerMl);
}

export function getInventoryUnitIsCompatible(
  fromUnit?: string | null,
  toUnit?: string | null,
  densityGPerMl?: number | null,
): boolean {
  return canConvertInventoryUnits(fromUnit, toUnit, densityGPerMl);
}

export function getInventoryUnitConversionValue(
  quantity: number,
  fromUnit?: string | null,
  toUnit?: string | null,
  densityGPerMl?: number | null,
): number | null {
  return convertInventoryQuantity(quantity, fromUnit, toUnit, densityGPerMl);
}

export function getInventoryUnitConversionLabel(
  fromUnit?: string | null,
  toUnit?: string | null,
): string {
  return getInventoryUnitConversionDescription(fromUnit, toUnit);
}

export function getInventoryUnitValidation(unit?: string | null): boolean {
  return isInventoryUnit(unit);
}

export function getInventoryUnitCanonical(unit?: string | null): string | null {
  return getInventoryBaseUnit(unit);
}

export function getInventoryUnitBaseLabel(unit?: string | null): string {
  return getInventoryBaseUnitLabel(unit);
}

export function getInventoryUnitConversionAllowed(
  fromUnit?: string | null,
  toUnit?: string | null,
  densityGPerMl?: number | null,
): boolean {
  return canConvertInventoryUnits(fromUnit, toUnit, densityGPerMl);
}

export function getInventoryUnitConversionSafe(
  fromUnit?: string | null,
  toUnit?: string | null,
): boolean {
  return canConvertInventoryUnits(fromUnit, toUnit);
}

export function getInventoryUnitConversionNeedsDensity(
  fromUnit?: string | null,
  toUnit?: string | null,
): boolean {
  return getDensityRequirement(fromUnit, toUnit);
}
