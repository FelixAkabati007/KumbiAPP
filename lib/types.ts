export interface MenuItem {
  id: string;
  name: string;
  description: string;
  price: number;
  category: "ghanaian" | "continental" | "beverages" | "desserts" | "sides";
  barcode?: string;
  inStock: boolean;
  isAvailable?: boolean;
  availabilityMode?: "manual" | "automatic";
  stockStatus?: "available" | "out_of_stock" | "recipe_required" | "manually_unavailable";
  stockShortages?: string[];
  image?: string; // Add image field for product images
  inventoryMode?: "recipe" | "direct";
  directInventoryId?: string;
  directUnitsPerSale?: number;
  directInventoryQuantity?: number;
  availableUnits?: number | null;
}

export interface OrderItem extends MenuItem {
  menuItemId?: string;
  recipeIngredientCount?: number;
  hasRecipeSteps?: boolean;
  quantity: number;
  status?: "pending" | "preparing" | "ready" | "served"; // Item-level status
  prepTime?: number; // Estimated preparation time in minutes
  notes?: string; // Item-specific notes
  orderId?: string;
  skipFinancialLedger?: boolean; // Unique order ID for this specific product
  orderNumber?: string; // Unique order number for this specific product
  discountPercent?: number;
  discountAmount?: number;
  discountReason?: string;
  approvedBy?: string;
  approvalToken?: string;
  reportCategory?: string;
}

export interface InventoryItem {
  id: string;
  name: string;
  sku: string;
  category: "ingredient" | "beverage" | "supply";
  departmentScope?: "housekeeping" | "kitchen" | "restaurant" | "hotel" | "operations" | "shared";
  quantity: string;
  unit: string;
  containerUnit?: string;
  quantityPerContainer?: string;
  containerCount?: string;
  costPerContainer?: string;
  costPerItem?: string;
  sellingPrice?: string;
  isGuestFolioItem?: boolean;
  reorderLevel: string;
  cost: string;
  supplier: string;
  baseUnit?: string;
  recipeUnit?: string;
  conversionRatio?: string;
  chefYieldPerStockUnit?: string;
  conversionType?: "standard" | "pack";
  densityGPerMl?: string;
  conversionRuleMissing?: boolean;
  lastUpdated?: string;
  }

export type SalesLineItem = OrderItem & {
  reportCategory?: string;
};

export interface SalesData {
  id: string;
  orderNumber: string;
  orderId?: string;
  date: string;
  items: OrderItem[];
  subtotal?: number;
  tax?: number;
  total: number;
  orderType: string;
  tableNumber?: string;
  customerName?: string;
  customerRefused?: boolean;
  paymentMethod: string;
  source?: "hotel" | "restaurant" | "event" | "gym" | "shared_event" | "shared";
  performedBy?: { id?: string; name?: string | null; email?: string; role?: string };
  type?: "sale" | "refund";
  skipFinancialLedger?: boolean;
}

export interface RefundRequest {
  id: string;
  orderId: string;
  orderNumber: string;
  customerName: string;
  customerRefused?: boolean;
  originalAmount: number;
  refundAmount: number;
  paymentMethod: string;
  reason: string;
  authorizedBy: string;
  additionalNotes?: string;
  status: "pending" | "approved" | "rejected" | "completed";
  requestedBy: string;
  requestedAt: Date;
  approvedBy?: string;
  approvedAt?: Date;
  completedAt?: Date;
  refundMethod?: string;
  transactionId?: string;
}

export interface RefundSettings {
  enabled: boolean;
  maxManagerRefund: number;
  requireApproval: boolean;
  approvalThreshold: number;
  allowedPaymentMethods: string[];
  requiredFields: string[];
  autoApproveSmallAmounts: boolean;
  smallAmountThreshold: number;
  timeLimit: number;
}

export interface RefundPolicy {
  timeLimit: number; // hours
  partialRefunds: boolean;
  exchangeOnly: boolean;
  restockingFee: number;
  documentationRequired: boolean;
}

export interface ReceiptData {
  orderNumber: string;
  date: string;
  time: string;
  items: {
    name: string;
    quantity: number;
    price: number;
    total: number;
    barcode?: string;
    originalPrice?: number;
    discountPercent?: number;
    discountAmount?: number;
    discountReason?: string;
  }[];
  discountAmount?: number;
  discountReason?: string;
  subtotal: number;
  tax: number;
  total: number;
  paymentMethod: string;
  customerName?: string;
  customerRefused?: boolean;
  tableNumber?: string;
  orderType: string;
  orderId?: string;
  businessName?: string;
  businessAddress?: string;
  businessPhone?: string;
  businessEmail?: string;
  performedBy?: {
    id?: string;
    name?: string | null;
    email?: string;
    role?: string;
  };
}

// Placeholder types for thermal printer test
export interface ThermalPrinterStatus {
  isConnected: boolean;
  isPrinting: boolean;
  lastPrinted: string | null;
  lastPrintedAt: string | null;
  error: string | null;
  paperStatus: string;
  temperature: number | null;
  printHeadStatus: string;
}

export interface PrintJob {
  id?: string;
  content: string;
  status?: string;
}

export interface ThermalPrinterConfig {
  enabled: boolean;
  port?: string;
  baudRate?: number;
}
