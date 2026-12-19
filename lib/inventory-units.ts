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
  t: { dimension: "mass", toBase: 1000000 },
  oz: { dimension: "mass", toBase: 28.349523125 },
  lb: { dimension: "mass", toBase: 453.59237 },
  ml: { dimension: "volume", toBase: 1 },
  cl: { dimension: "volume", toBase: 10 },
  dl: { dimension: "volume", toBase: 100 },
  l: { dimension: "volume", toBase: 1000 },
  fl_oz: { dimension: "volume", toBase: 29.5735295625 },
  peg: { dimension: "volume", toBase: 30 },
  shot: { dimension: "volume", toBase: 44.36029434375 }, // 1.5 US fluid ounces (standard bar shot / miniature mug)
  pt: { dimension: "volume", toBase: 473.176473 },
  qt: { dimension: "volume", toBase: 946.352946 },
  gal: { dimension: "volume", toBase: 3785.411784 },
  imp_gal: { dimension: "volume", toBase: 4546.09 },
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
  disher: "scoop",
  dishers: "scoop",
  pinch: "pinch",
  pinches: "pinch",
  dash: "pinch",
  dashes: "pinch",
  drop: "drop",
  drops: "drop",
  splash: "drop",
  splashes: "drop",
  handful: "handful",
  handfuls: "handful",
  tsp: "tsp",
  teaspoon: "tsp",
  teaspoons: "tsp",
  tbsp: "tbsp",
  tbs: "tbsp",
  tablespoon: "tbsp",
  tablespoons: "tbsp",
  portion: "portion",
  portions: "portion",
  serving: "serving",
  servings: "serving",
  plate: "serving",
  plates: "serving",
};

const QUICK_CHEF_SUGGESTION_LABELS: Record<string, string> = {
  slice: "Slice",
  ladle: "Ladle",
  scoop: "Scoop",
  pinch: "Pinch",
  tsp: "Teaspoon",
  tbsp: "Tablespoon",
};

const CHEF_UNIT_LABELS: Record<string, string> = {
  ...QUICK_CHEF_SUGGESTION_LABELS,
  drop: "Drop / Splash",
  handful: "Handful",
  portion: "Portion",
  serving: "Serving",
};

const UNIT_ALIASES: Record<string, keyof typeof FACTORS> = {
  mg: "mg",
  milligram: "mg",
  milligrams: "mg",
  milligramme: "mg",
  milligrammes: "mg",
  g: "g",
  gm: "g",
  gms: "g",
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
  kgs: "kg",
  kilogram: "kg",
  kilograms: "kg",
  kilogramme: "kg",
  kilogrammes: "kg",
  kilo: "kg",
  kilos: "kg",
  t: "t",
  tonne: "t",
  tonnes: "t",
  ton: "t",
  tons: "t",
  "metric ton": "t",
  mt: "t",
  oz: "oz",
  ounce: "oz",
  ounces: "oz",
  lb: "lb",
  lbs: "lb",
  pound: "lb",
  pounds: "lb",
  "#": "lb",
  ml: "ml",
  mls: "ml",
  millilitre: "ml",
  millilitres: "ml",
  milliliter: "ml",
  milliliters: "ml",
  dl: "dl",
  decilitre: "dl",
  decilitres: "dl",
  deciliter: "dl",
  deciliters: "dl",
  l: "l",
  ltr: "l",
  ltrs: "l",
  litre: "l",
  litres: "l",
  liter: "l",
  liters: "l",
  fl_oz: "fl_oz",
  "fl oz": "fl_oz",
  floz: "fl_oz",
  "fluid ounce": "fl_oz",
  "fluid ounces": "fl_oz",
  cl: "cl",
  centilitre: "cl",
  centilitres: "cl",
  centiliter: "cl",
  centiliters: "cl",
  peg: "peg",
  pegs: "peg",
  "30ml": "peg",
  shot: "shot",
  shots: "shot",
  tot: "shot",
  tots: "shot",
  jigger: "shot",
  jiggers: "shot",
  pour: "shot",
  pours: "shot",
  "44ml": "shot",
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
  imp_gal: "imp_gal",
  "imp gal": "imp_gal",
  "imperial gallon": "imp_gal",
  "imperial gallons": "imp_gal",
  unit: "unit",
  units: "unit",
  single: "unit",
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
  rack: "unit",
  racks: "unit",
  pack: "unit",
  packs: "unit",
  packet: "unit",
  packets: "unit",
  pkt: "unit",
  pkts: "unit",
  pallet: "unit",
  pallets: "unit",
  can: "unit",
  cans: "unit",
  tinned: "unit",
  bottle: "unit",
  bottles: "unit",
  sack: "unit",
  sacks: "unit",
  bale: "unit",
  bales: "unit",
  crate: "unit",
  crates: "unit",
  carton: "unit",
  cartons: "unit",
  ctn: "unit",
  ctns: "unit",
  case: "unit",
  cases: "unit",
  cs: "unit",
  pk: "unit",
  pks: "unit",
  bx: "unit",
  bxs: "unit",
  bg: "unit",
  bgs: "unit",
  flat: "unit",
  flats: "unit",
  tub: "unit",
  tubs: "unit",
  pail: "unit",
  pails: "unit",
  bucket: "unit",
  buckets: "unit",
  drum: "unit",
  drums: "unit",
  keg: "unit",
  kegs: "unit",
  cask: "unit",
  casks: "unit",
  jerrycan: "unit",
  jerrycans: "unit",
  "jerry can": "unit",
  "kufuor gallon": "unit",
  bbl: "unit",
  barrel: "unit",
  barrels: "unit",
  sleeve: "unit",
  sleeves: "unit",
  split: "unit",
  splits: "unit",
  strip: "unit",
  strips: "unit",
  btl: "unit",
  btls: "unit",
  tin: "unit",
  tins: "unit",
  dz: "unit",
  dozen: "unit",
  dozens: "unit",
  pair: "unit",
  pairs: "unit",
  set: "unit",
  sets: "unit",
  bulb: "unit",
  bulbs: "unit",
  clove: "unit",
  cloves: "unit",
  knob: "unit",
  knobs: "unit",
  bunch: "unit",
  bunches: "unit",
  bundle: "unit",
  bundles: "unit",
  head: "unit",
  heads: "unit",
  leaf: "unit",
  leaves: "unit",
  root: "unit",
  roots: "unit",
  tuber: "unit",
  tubers: "unit",
  stalk: "unit",
  stalks: "unit",
  sprig: "unit",
  sprigs: "unit",
  pod: "unit",
  pods: "unit",
  punnet: "unit",
  punnets: "unit",
  loaf: "unit",
  loaves: "unit",
  cube: "unit",
  cubes: "unit",
  block: "unit",
  blocks: "unit",
  fillet: "unit",
  fillets: "unit",
  stick: "unit",
  sticks: "unit",
  sheet: "unit",
  sheets: "unit",
  wedge: "unit",
  wedges: "unit",
  c: "unit",
  cup: "unit",
  cups: "unit",
  portion: "unit",
  portions: "unit",
  serving: "unit",
  servings: "unit",
  sachet: "unit",
  sachets: "unit",
  pouch: "unit",
  pouches: "unit",
  jar: "unit",
  jars: "unit",
  bowl: "unit",
  bowls: "unit",
  container: "unit",
  containers: "unit",
  "takeaway bowl": "unit",
  "garlic bulb": "unit",
  "ginger knob": "unit",
  "lettuce head": "unit",
  "cabbage head": "unit",
  "bay leaf": "unit",
  yield: "unit",
  percent: "unit",
  percentage: "unit",
  "%": "unit",
  yield_percent: "unit",
};

export interface InventoryUnitCatalogEntry {
  value: string;
  label: string;
  aliases: string[];
  description: string;
}

export interface InventoryUnitCategory {
  category: string;
  units: InventoryUnitCatalogEntry[];
}

export const INVENTORY_UNIT_CATEGORIES: InventoryUnitCategory[] = [
  {
    category: "Weight & Mass Units",
    units: [
      { value: "kg", label: "Kilogram (KG)", aliases: ["kg", "kgs", "kilo", "kilos", "kilogram", "kilograms", "kilogramme", "kilogrammes"], description: "Standard metric purchase or storage weight; recipes can use kg or g." },
      { value: "g", label: "Gram (G)", aliases: ["g", "gm", "gms", "gram", "grams", "gramme", "grammes"], description: "Canonical fine weight unit for solid kitchen ingredients." },
      { value: "mg", label: "Milligram (MG)", aliases: ["mg", "milligram", "milligrams", "milligramme", "milligrammes"], description: "Ultra-fine weight unit (0.001 g) for spices, extracts, and additives." },
      { value: "t", label: "Metric Tonne (t)", aliases: ["t", "tonne", "tonnes", "ton", "tons", "metric ton", "mt"], description: "Bulk commercial weight (1,000 kg) for wholesale sack and grain deliveries." },
      { value: "lb", label: "Pound (LB / #)", aliases: ["lb", "lbs", "pound", "pounds", "#"], description: "Imperial mass unit (453.59 g / 0.4536 kg) used for meat and bulk cuts." },
      { value: "oz", label: "Ounce (OZ)", aliases: ["oz", "ounce", "ounces"], description: "Imperial weight unit (28.35 g) for meat portions and dry ingredients." },
    ],
  },
  {
    category: "Volume & Bar Liquid Units",
    units: [
      { value: "l", label: "Litre / Liter (L)", aliases: ["l", "ltr", "ltrs", "liter", "liters", "litre", "litres"], description: "Standard metric volume; recipes can use L, cl, or ml automatically." },
      { value: "ml", label: "Millilitre / Milliliter (ML)", aliases: ["ml", "mls", "milliliter", "milliliters", "millilitre", "millilitres"], description: "Canonical liquid volume unit for bar pours and cooking liquids." },
      { value: "cl", label: "Centilitre / Centiliter (CL)", aliases: ["cl", "centiliter", "centiliters", "centilitre", "centilitres"], description: "Centilitre (10 ml) commonly used in canned beverages (e.g. 33 cl) and spirits." },
      { value: "dl", label: "Decilitre / Deciliter (DL)", aliases: ["dl", "deciliter", "deciliters", "decilitre", "decilitres"], description: "Decilitre (100 ml) European culinary liquid measure." },
      { value: "fl_oz", label: "Fluid Ounce (fl oz)", aliases: ["fl_oz", "fl oz", "floz", "fluid ounce", "fluid ounces"], description: "US fluid ounce (29.57 ml) for cocktail and syrup recipes." },
      { value: "peg", label: "Standard Bar Peg (30 ml)", aliases: ["peg", "pegs", "30ml"], description: "Standard 30 ml metric single spirit pour / jigger measure." },
      { value: "shot", label: "Shot / Tot (1.5 fl oz / 44.4 ml)", aliases: ["shot", "shots", "tot", "tots", "jigger", "jiggers", "pour", "pours", "44ml"], description: "Standard bar shot / miniature mug (1.5 fl oz / 44.4 ml); set Chef Yield to customize." },
      { value: "pt", label: "Pint (PT)", aliases: ["pt", "pint", "pints"], description: "US liquid pint (473.18 ml / 16 fl oz)." },
      { value: "qt", label: "Quart (QT)", aliases: ["qt", "quart", "quarts"], description: "US liquid quart (946.35 ml / 2 pints)." },
      { value: "gal", label: "US Gallon (GAL)", aliases: ["gal", "gallon", "gallons"], description: "US liquid gallon (3.785 L / 128 fl oz)." },
      { value: "imp_gal", label: "Imperial Gallon (Imp Gal)", aliases: ["imp_gal", "imp gal", "imperial gallon", "imperial gallons"], description: "UK / Commonwealth gallon (4.546 L)." },
      { value: "c", label: "Cup (C / 237 ml)", aliases: ["c", "cup", "cups"], description: "Culinary cup (236.6 ml for liquids, or set Chef Yield per stock unit for dry goods)." },
    ],
  },
  {
    category: "Procurement & Bulk Packaging",
    units: [
      { value: "crate", label: "Crate", aliases: ["crate", "crates"], description: "Beverage or produce crate; configure items per crate in Bulk Packaging." },
      { value: "carton", label: "Carton (CTN)", aliases: ["carton", "cartons", "ctn", "ctns"], description: "Bulk carton packaging; set items per carton in Bulk Packaging." },
      { value: "cs", label: "Case (CS)", aliases: ["case", "cases", "cs"], description: "Wholesale supplier case; configure units per case separately." },
      { value: "bx", label: "Box (BX)", aliases: ["box", "boxes", "bx", "bxs"], description: "Purchase box packaging; configure units per box separately." },
      { value: "pk", label: "Pack (PK)", aliases: ["pack", "packs", "pk", "pks", "packet", "packets", "pkt", "pkts"], description: "Purchase pack or packet; configure units per pack separately." },
      { value: "bg", label: "Bag (BG)", aliases: ["bag", "bags", "bg", "bgs"], description: "Purchase bag; configure weight or units per bag separately." },
      { value: "sack", label: "Sack", aliases: ["sack", "sacks"], description: "Heavy wholesale grain, flour, onion, or charcoal sack." },
      { value: "bale", label: "Bale", aliases: ["bale", "bales"], description: "Bundled commercial bale (e.g. sachet/bottled water packs, linens)." },
      { value: "pallet", label: "Pallet", aliases: ["pallet", "pallets"], description: "Full warehouse pallet load." },
      { value: "tray", label: "Tray", aliases: ["tray", "trays"], description: "Egg tray, pastry tray, or shrink-wrapped can tray." },
      { value: "rack", label: "Rack", aliases: ["rack", "racks"], description: "Kitchen or storage rack container (eggs, meat, or glassware)." },
      { value: "flat", label: "Flat", aliases: ["flat", "flats"], description: "Shallow produce or nursery flat tray." },
      { value: "bottle", label: "Bottle", aliases: ["bottle", "bottles"], description: "Bottle packaging; set ml per bottle or Stock Unit to ml when poured." },
      { value: "jerrycan", label: "Jerrycan / Gallon Can", aliases: ["jerrycan", "jerrycans", "jerry can", "kufuor gallon"], description: "Reusable 5L/20L/25L oil or liquid jerrycan container." },
      { value: "keg", label: "Keg / Cask", aliases: ["keg", "kegs", "cask", "casks"], description: "Pressurized draft beverage keg or cellar cask." },
      { value: "can", label: "Can (#10, #5, Canned)", aliases: ["can", "cans", "tinned"], description: "Sealed food or beverage can." },
      { value: "tin", label: "Tin", aliases: ["tin", "tins"], description: "Metal food tin container (e.g. tomato paste, milk, corned beef)." },
      { value: "jar", label: "Jar", aliases: ["jar", "jars"], description: "Glass or plastic jar (spices, preserves, sauces)." },
      { value: "tub", label: "Tub / Pail / Bucket", aliases: ["tub", "tubs", "pail", "pails", "bucket", "buckets"], description: "Bulk bucket, pail, or kitchen tub (ice cream, margarine, mayonnaise)." },
      { value: "sachet", label: "Sachet / Pouch", aliases: ["sachet", "sachets", "pouch", "pouches"], description: "Single or bulk flexible pouch / sachet." },
      { value: "drum", label: "Drum", aliases: ["drum", "drums"], description: "Industrial steel or plastic storage drum." },
      { value: "bbl", label: "Barrel (BBL)", aliases: ["bbl", "barrel", "barrels"], description: "Standard commercial barrel container." },
      { value: "roll", label: "Roll", aliases: ["roll", "rolls"], description: "Rolled consumables (foil, cling film, toilet tissue, kitchen paper)." },
      { value: "sleeve", label: "Split / Sleeve", aliases: ["sleeve", "sleeves", "split", "splits"], description: "Sleeved stack of disposable cups, lids, or foil containers." },
      { value: "strip", label: "Strip", aliases: ["strip", "strips"], description: "Connected strip of condiment sachets, bouillon, or packets." },
      { value: "bowl", label: "Bowl / Takeaway Container", aliases: ["bowl", "bowls", "takeaway bowl", "container", "containers"], description: "Single takeaway pack, bowl, or disposable food container." },
    ],
  },
  {
    category: "Countable Storage & Produce Units",
    units: [
      { value: "unit", label: "Unit", aliases: ["unit", "units", "single"], description: "Canonical countable item; one discrete physical stock item." },
      { value: "ea", label: "Each (EA)", aliases: ["each", "ea"], description: "Individual countable item." },
      { value: "pc", label: "Piece (PC)", aliases: ["pc", "pcs", "piece", "pieces"], description: "Individual physical piece." },
      { value: "pcs", label: "Pieces (PCS)", aliases: ["pcs", "pieces", "piece", "pc"], description: "Countable physical pieces (legacy code compatibility)." },
      { value: "piece", label: "Piece (Legacy)", aliases: ["piece", "pieces"], description: "Single physical piece (legacy code compatibility)." },
      { value: "item", label: "Item", aliases: ["item", "items"], description: "Generic countable stock item." },
      { value: "ct", label: "Count (CT)", aliases: ["count", "counts", "ct"], description: "Individual counted item." },
      { value: "dz", label: "Dozen (DZ / 12)", aliases: ["dozen", "dozens", "dz"], description: "Group of 12 countable items." },
      { value: "pair", label: "Pair", aliases: ["pair", "pairs"], description: "Matched pair (e.g. gloves, slippers, cutlery pairs)." },
      { value: "set", label: "Set", aliases: ["set", "sets"], description: "Complete multi-piece kit or tableware set." },
      { value: "btl", label: "Bottle (BTL)", aliases: ["btl", "btls", "bottle", "bottles"], description: "Bottled countable item (short code BTL)." },
      { value: "bulb", label: "Bulb", aliases: ["bulb", "bulbs", "garlic bulb"], description: "Whole produce bulb (garlic, fennel)." },
      { value: "clove", label: "Clove", aliases: ["clove", "cloves"], description: "Individual garlic segment or spice clove." },
      { value: "knob", label: "Knob", aliases: ["knob", "knobs", "ginger knob"], description: "Ginger or galangal root knob." },
      { value: "bunch", label: "Bunch / Bundle", aliases: ["bunch", "bunches", "bundle", "bundles"], description: "Tied bunch of herbs, spring onions, or greens." },
      { value: "head", label: "Head", aliases: ["head", "heads", "lettuce head", "cabbage head"], description: "Whole cabbage, lettuce, cauliflower, or broccoli head." },
      { value: "leaf", label: "Leaf", aliases: ["leaf", "leaves", "bay leaf"], description: "Individual bay leaf, lettuce leaf, or banana leaf." },
      { value: "root", label: "Root / Tuber", aliases: ["root", "roots", "tuber", "tubers"], description: "Whole yam, cassava, cocoyam, or root vegetable." },
      { value: "stalk", label: "Stalk", aliases: ["stalk", "stalks"], description: "Individual celery, lemongrass, or rhubarb stalk." },
      { value: "sprig", label: "Sprig", aliases: ["sprig", "sprigs"], description: "Fresh herb sprig (rosemary, thyme, mint, dill)." },
      { value: "pod", label: "Pod", aliases: ["pod", "pods"], description: "Whole okra, vanilla, or cardamom pod." },
      { value: "punnet", label: "Punnet", aliases: ["punnet", "punnets"], description: "Small berry or cherry-tomato fruit basket." },
      { value: "loaf", label: "Loaf", aliases: ["loaf", "loaves"], description: "Whole bread loaf or meatloaf." },
      { value: "cube", label: "Cube", aliases: ["cube", "cubes"], description: "Stock seasoning cube (e.g. Maggi/Knorr) or sugar cube." },
      { value: "block", label: "Block", aliases: ["block", "blocks"], description: "Cheese, tofu, or butter block." },
      { value: "fillet", label: "Fillet", aliases: ["fillet", "fillets"], description: "Portioned boneless fish or poultry fillet." },
      { value: "stick", label: "Stick", aliases: ["stick", "sticks"], description: "Cinnamon stick, butter stick, or skewer." },
      { value: "sheet", label: "Sheet", aliases: ["sheet", "sheets"], description: "Nori sheet, pastry sheet, foil sheet, or baking paper." },
      { value: "wedge", label: "Wedge", aliases: ["wedge", "wedges"], description: "Cut lemon, lime, orange, or cheese wedge." },
    ],
  },
  {
    category: "Portion & Culinary Recipe Units",
    units: [
      { value: "tsp", label: "Teaspoon (tsp)", aliases: ["tsp", "teaspoon", "teaspoons"], description: "Culinary teaspoon (4.93 ml on liquids, or set Chef Yield per stock unit)." },
      { value: "tbsp", label: "Tablespoon (tbsp)", aliases: ["tbsp", "tbs", "tablespoon", "tablespoons"], description: "Culinary tablespoon (14.79 ml on liquids, or set Chef Yield per stock unit)." },
      { value: "drop", label: "Drop / Splash", aliases: ["drop", "drops", "splash", "splashes"], description: "Cocktail bitters, essence, or seasoning drop." },
      { value: "pinch", label: "Pinch / Dash", aliases: ["pinch", "pinches", "dash", "dashes"], description: "Small dry spice pinch or dash; requires Chef Yield per stock unit." },
      { value: "handful", label: "Handful", aliases: ["handful", "handfuls"], description: "Recipe prep handful; requires Chef Yield per stock unit." },
      { value: "scoop", label: "Scoop / Disher", aliases: ["scoop", "scoops", "disher", "dishers"], description: "Portion scoop (ice cream, mash, rice); requires Chef Yield per stock unit." },
      { value: "ladle", label: "Ladle (portion)", aliases: ["ladle", "ladles"], description: "Soup, stew, or sauce ladle portion; requires Chef Yield per stock unit." },
      { value: "slice", label: "Slice", aliases: ["slice", "slices"], description: "Cut bread, cake, cheese, or tomato slice; requires Chef Yield per stock unit." },
      { value: "portion", label: "Portion", aliases: ["portion", "portions"], description: "Measured kitchen prep portion; requires Chef Yield per stock unit." },
      { value: "serving", label: "Serving / Plate", aliases: ["serving", "servings", "plate", "plates"], description: "Single plated customer meal or beverage serving." },
    ],
  },
  {
    category: "Operational Management Units",
    units: [
      { value: "yield_percent", label: "Yield Percentage (%)", aliases: ["yield", "percent", "percentage", "%", "yield_percent"], description: "Operational trim/butchery yield percentage metric." },
    ],
  },
];

export const ALL_CANONICAL_UNIT_VALUES: readonly string[] = Array.from(
  new Set(
    INVENTORY_UNIT_CATEGORIES.flatMap((cat) => cat.units.map((u) => u.value)).concat([
      "pack",
      "box",
      "bag",
      "pail",
      "units",
    ]),
  ),
);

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
  single: "unit",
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
  ctn: "carton",
  ctns: "carton",
  case: "case",
  cases: "case",
  cs: "case",
  pack: "pack",
  packs: "pack",
  packet: "pack",
  packets: "pack",
  pkt: "pack",
  pkts: "pack",
  pk: "pack",
  pks: "pack",
  box: "box",
  boxes: "box",
  bx: "box",
  bxs: "box",
  bag: "bag",
  bags: "bag",
  bg: "bag",
  bgs: "bag",
  tray: "tray",
  trays: "tray",
  rack: "rack",
  racks: "rack",
  sack: "sack",
  sacks: "sack",
  bale: "bale",
  bales: "bale",
  bottle: "bottle",
  bottles: "bottle",
  btl: "bottle",
  btls: "bottle",
  jerrycan: "jerrycan",
  jerrycans: "jerrycan",
  "jerry can": "jerrycan",
  "kufuor gallon": "jerrycan",
  keg: "keg",
  kegs: "keg",
  cask: "keg",
  casks: "keg",
  can: "can",
  cans: "can",
  tinned: "can",
  tin: "tin",
  tins: "tin",
  jar: "jar",
  jars: "jar",
  tub: "tub",
  tubs: "tub",
  pail: "tub",
  pails: "tub",
  bucket: "tub",
  buckets: "tub",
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
  split: "sleeve",
  splits: "sleeve",
  strip: "strip",
  strips: "strip",
  dz: "dozen",
  dozen: "dozen",
  dozens: "dozen",
  pair: "pair",
  pairs: "pair",
  set: "set",
  sets: "set",
  bulb: "bulb",
  bulbs: "bulb",
  clove: "clove",
  cloves: "clove",
  knob: "knob",
  knobs: "knob",
  bunch: "bunch",
  bunches: "bunch",
  bundle: "bunch",
  bundles: "bunch",
  head: "head",
  heads: "head",
  leaf: "leaf",
  leaves: "leaf",
  root: "root",
  roots: "root",
  tuber: "root",
  tubers: "root",
  stalk: "stalk",
  stalks: "stalk",
  sprig: "sprig",
  sprigs: "sprig",
  pod: "pod",
  pods: "pod",
  punnet: "punnet",
  punnets: "punnet",
  loaf: "loaf",
  loaves: "loaf",
  cube: "cube",
  cubes: "cube",
  block: "block",
  blocks: "block",
  fillet: "fillet",
  fillets: "fillet",
  stick: "stick",
  sticks: "stick",
  sheet: "sheet",
  sheets: "sheet",
  wedge: "wedge",
  wedges: "wedge",
  c: "cup",
  cup: "cup",
  cups: "cup",
  portion: "portion",
  portions: "portion",
  serving: "serving",
  servings: "serving",
  plate: "serving",
  plates: "serving",
  sachet: "sachet",
  sachets: "sachet",
  pouch: "sachet",
  pouches: "sachet",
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
  "rack",
  "sack",
  "bale",
  "tub",
  "drum",
  "keg",
  "jerrycan",
  "barrel",
  "pallet",
  "flat",
  "sleeve",
  "strip",
  "dozen",
  "pair",
  "set",
  "punnet",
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
      ? ["ml", "cl", "dl", "l", "fl_oz", "peg", "shot", "pt", "qt", "gal", "c"]
      : dimension === "count"
        ? ["unit"]
        : [];
  const automaticSuggestions = automatic.map((value) => ({ value, label: getInventoryUnitLabel(value), kind: "automatic" as const }));
  const yieldSuggestions = Object.entries(QUICK_CHEF_SUGGESTION_LABELS).map(([value, label]) => ({ value, label, kind: "yield" as const }));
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

  // 1. Culinary spoon / cup measures: apply custom chef yield BEFORE expanding to ml when stocking by mass/count
  const isSpoon =
    normalizedRecipe === "tsp" ||
    normalizedRecipe === "teaspoon" ||
    normalizedRecipe === "teaspoons" ||
    normalizedRecipe === "tbsp" ||
    normalizedRecipe === "tbs" ||
    normalizedRecipe === "tablespoon" ||
    normalizedRecipe === "tablespoons";
  const isCup =
    normalizedRecipe === "c" ||
    normalizedRecipe === "cup" ||
    normalizedRecipe === "cups";
  if ((isSpoon || isCup) && chefYield !== null && stockDimRaw !== "volume") {
    return applyYieldLoss(quantity / chefYield);
  }

  let effectiveQuantity = quantity;
  let effectiveRecipeUnit = recipeUnit;
  if (normalizedRecipe === "tsp" || normalizedRecipe === "teaspoon" || normalizedRecipe === "teaspoons") {
    effectiveQuantity = quantity * 4.92892;
    effectiveRecipeUnit = "ml";
  } else if (
    normalizedRecipe === "tbsp" ||
    normalizedRecipe === "tbs" ||
    normalizedRecipe === "tablespoon" ||
    normalizedRecipe === "tablespoons"
  ) {
    effectiveQuantity = quantity * 14.7868;
    effectiveRecipeUnit = "ml";
  } else if (isCup && stockDimRaw === "volume") {
    effectiveQuantity = quantity * 236.5882365;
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
    mg: "Milligram (mg)",
    g: "Gram (g)",
    kg: "Kilogram (kg)",
    t: "Metric Tonne (t)",
    oz: "Ounce (oz)",
    lb: "Pound (lb)",
    ml: "Millilitre (ml)",
    cl: "Centilitre (cl)",
    dl: "Decilitre (dl)",
    l: "Litre (l)",
    fl_oz: "Fluid ounce (fl oz)",
    peg: "Bar Peg (30 ml)",
    shot: "Shot / Tot (1.5 fl oz / 44.4 ml)",
    pt: "Pint (pt)",
    qt: "Quart (qt)",
    gal: "US Gallon (gal)",
    imp_gal: "Imperial Gallon (imp gal)",
    unit: "Unit",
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
