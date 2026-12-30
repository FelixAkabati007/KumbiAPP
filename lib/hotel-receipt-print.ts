import type { TaxConfiguration } from "@/lib/settings";
import { calculateTaxes } from "@/lib/tax-calc";
import {
  levyRowsHtml,
  graFiscalHeaderHtml,
  graFiscalFooterHtml,
  STATUTORY_LEVIES_HEADER,
} from "@/lib/levy-presentation";

export interface HotelReceiptItem {
  description: string;
  quantity: number;
  totalAmount: number;
}

export interface HotelReceiptData {
  title: string;
  orderNumber: string;
  guestName: string;
  roomNumber?: string;
  hotel: {
    name: string;
    email?: string;
    phone?: string;
    address?: string;
    logo?: string;
  };
  bookingAccount?: { name?: string | null; email?: string | null; role?: string | null };
  bookedBy?: { name?: string | null; role?: string | null };
  checkedInBy?: { name?: string | null };
  checkedOutBy?: { name?: string | null };
  checkedInAt?: string | Date | null;
  checkedOutAt?: string | Date | null;
  date?: Date;
  items: HotelReceiptItem[];
  subtotal?: number;
  tax?: number;
  taxInclusive?: boolean;
  total: number;
  balance?: number;
  footer?: string;
  taxConfig?: Partial<TaxConfiguration>;
  module?: "rooms" | "pos" | "events";
  paperSize?: "58mm" | "80mm" | "standard";
}

function escapeHtml(value: string) {
  return value.replace(/[&<>"']/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#039;" })[character] || character);
}

export async function printHotelReceipt(receipt: HotelReceiptData) {
  const paperSize = receipt.paperSize || "80mm";
  const is58mm = paperSize === "58mm";
  const isStandard = paperSize === "standard";

  const printWindow = window.open("", "kumbiapp-hotel-receipt-print", is58mm ? "width=320,height=600" : isStandard ? "width=760,height=900" : "width=420,height=720");
  if (!printWindow) {
    // Popup blockers reject windows opened after an async check-in request. The
    // browser print command itself is not a popup and remains available.
    window.print();
    return;
  }
  const date = receipt.date || new Date();
  const rawItems = receipt.items.length ? receipt.items : [{ description: "Guest folio charge", quantity: 1, totalAmount: receipt.total }];
  const items = is58mm
    ? rawItems.map((item) => `<div class="item"><span style="font-weight: 500; word-break: break-word;">${escapeHtml(item.description)}</span><div class="item-row"><span>${item.quantity}x</span><strong>GHS ${item.totalAmount.toFixed(2)}</strong></div></div>`).join("")
    : rawItems.map((item) => `<div class="item"><span style="word-break: break-word;">${escapeHtml(item.description)}</span><span>${item.quantity}</span><strong>GHS ${item.totalAmount.toFixed(2)}</strong></div>`).join("");

  const moduleName = receipt.module || (receipt.title.toLowerCase().includes("event") ? "events" : "rooms");
  const isTaxEnabled =
    Boolean(receipt.taxConfig?.enabled) &&
    (moduleName === "events"
      ? receipt.taxConfig?.appliesToEvents !== false
      : receipt.taxConfig?.appliesToRooms !== false);

  let subtotal = receipt.subtotal != null ? receipt.subtotal : receipt.total;
  let levyResult = isTaxEnabled
    ? calculateTaxes(subtotal, receipt.taxConfig, moduleName)
    : { breakdown: {}, tax: 0, total: receipt.total };
  let grandTotal = isTaxEnabled ? levyResult.total : receipt.total;

  if (receipt.taxInclusive) {
    if (receipt.total <= 0) {
      subtotal = 0;
      levyResult = { breakdown: {}, tax: 0, total: 0 };
      grandTotal = 0;
    } else if (receipt.subtotal != null && receipt.tax != null && receipt.tax > 0) {
      subtotal = receipt.subtotal;
      levyResult = isTaxEnabled
        ? calculateTaxes(subtotal, receipt.taxConfig, moduleName)
        : { breakdown: {}, tax: receipt.tax, total: receipt.total };
      grandTotal = receipt.total;
    } else if (isTaxEnabled) {
      const extracted = calculateTaxes(
        receipt.total,
        { ...receipt.taxConfig, pricingMode: "inclusive" },
        moduleName,
      );
      levyResult = extracted;
      subtotal = extracted.subtotal;
      grandTotal = receipt.total;
    } else {
      subtotal = receipt.total;
      grandTotal = receipt.total;
    }
  }

  const isFiscal = isTaxEnabled && receipt.taxConfig?.graEVatEnabled !== false;
  const fiscalHeader = isFiscal
    ? graFiscalHeaderHtml({
        tin: receipt.taxConfig?.tin,
        orderNumber: receipt.orderNumber,
        total: grandTotal,
        date: date.toISOString().slice(0, 10),
      })
    : "";

  const fiscalFooter = isFiscal
    ? graFiscalFooterHtml({
        tin: receipt.taxConfig?.tin,
        orderNumber: receipt.orderNumber,
        total: grandTotal,
        date: date.toISOString().slice(0, 10),
      })
    : "";

  const levyRowsBlock =
    isTaxEnabled && levyResult.tax > 0
      ? `<div class="statutory-levies" style="border-top: 1px dashed #bbb; margin-top: 6px; padding-top: 4px;">
          <div style="font-weight: 600; font-size: 11px; margin-bottom: 3px;">${STATUTORY_LEVIES_HEADER}</div>
          ${levyRowsHtml(levyResult.breakdown, receipt.taxConfig, subtotal, "GHS ")}
         </div>`
      : "";

  const pageSizeStyle = is58mm
    ? `@page { size: 58mm auto; margin: 2mm; }
    body { margin: 0; color: #111; background: #fff; font: 10.5px/1.3 Arial, sans-serif; width: 50mm; }
    .receipt { width: 50mm; margin: 0 auto; }
    .header h2 { margin: 0 0 2px; font-size: 14px; }
    .header p, .footer p { margin: 1px 0; font-size: 9.5px; }
    .header img { max-width: 32mm; max-height: 14mm; object-fit: contain; margin-bottom: 2px; }
    .meta p, .item, .total { display: flex; justify-content: space-between; gap: 4px; margin: 2px 0; font-size: 10px; }
    .item { flex-direction: column; margin: 3px 0; }
    .item-row { display: flex; justify-content: space-between; width: 100%; }
    .total { border-top: 1px solid #111; margin-top: 6px; padding-top: 4px; font-size: 12px; font-weight: 700; }
    @media print { body { width: 50mm; } }`
    : isStandard
      ? `@page { size: portrait; margin: 10mm; }
    body { margin: 0; color: #111; background: #fff; font: 13px/1.5 Arial, sans-serif; width: 100%; max-width: 175mm; margin: 0 auto; }
    .receipt { width: 100%; max-width: 175mm; margin: 0 auto; padding: 12px; border: 1px solid #ddd; }
    .header h2 { margin: 0 0 6px; font-size: 20px; }
    .header p, .footer p { margin: 3px 0; font-size: 12px; }
    .header img { max-width: 50mm; max-height: 22mm; object-fit: contain; margin-bottom: 6px; }
    .meta p, .item, .total { display: flex; justify-content: space-between; gap: 12px; margin: 4px 0; font-size: 13px; }
    .item { display: flex; justify-content: space-between; width: 100%; }
    .total { border-top: 2px solid #111; margin-top: 10px; padding-top: 8px; font-size: 16px; font-weight: 700; }
    @media print { body { width: 100%; max-width: 175mm; } }`
      : `@page { size: 80mm auto; margin: 3mm; }
    body { margin: 0; color: #111; background: #fff; font: 12px/1.4 Arial, sans-serif; width: 72mm; }
    .receipt { width: 72mm; margin: 0 auto; }
    .header h2 { margin: 0 0 4px; font-size: 17px; }
    .header p, .footer p { margin: 2px 0; }
    .header img { max-width: 42mm; max-height: 18mm; object-fit: contain; margin-bottom: 4px; }
    .meta p, .item, .total { display: flex; justify-content: space-between; gap: 8px; margin: 4px 0; }
    .item { display: flex; justify-content: space-between; width: 100%; }
    .total { border-top: 1px solid #111; margin-top: 8px; padding-top: 6px; font-size: 14px; font-weight: 700; }
    @media print { body { width: 72mm; } }`;

  const markup = `<!doctype html><html><head><title>${escapeHtml(receipt.title)} ${escapeHtml(receipt.orderNumber)}</title><style>
    * { box-sizing: border-box; }
    ${pageSizeStyle}
    .header, .footer { text-align: center; }
    .meta strong, .item strong { white-space: nowrap; } hr { border: 0; border-top: 1px solid #111; margin: 8px 0; }
  </style></head><body><main class="receipt"><header class="header">${receipt.hotel.logo ? `<img src="${escapeHtml(receipt.hotel.logo)}" alt="${escapeHtml(receipt.hotel.name)} logo">` : ""}<h2>${escapeHtml(receipt.hotel.name)}</h2>${receipt.hotel.address ? `<p>${escapeHtml(receipt.hotel.address)}</p>` : ""}${receipt.hotel.phone ? `<p>${escapeHtml(receipt.hotel.phone)}</p>` : ""}${receipt.hotel.email ? `<p>${escapeHtml(receipt.hotel.email)}</p>` : ""}<p>${escapeHtml(receipt.title)}</p></header><section class="meta"><p><strong>Receipt #:</strong><span>${escapeHtml(receipt.orderNumber)}</span></p><p><strong>Guest:</strong><span>${escapeHtml(receipt.guestName)}</span></p>${receipt.roomNumber ? `<p><strong>Room:</strong><span>${escapeHtml(receipt.roomNumber)}</span></p>` : ""}<p><strong>Date:</strong><span>${date.toLocaleString()}</span></p>${receipt.bookingAccount?.name || receipt.bookingAccount?.email ? `<p><strong>Booking account:</strong><span>${escapeHtml(receipt.bookingAccount.name || receipt.bookingAccount.email || "—")}${receipt.bookingAccount.role ? ` (${escapeHtml(receipt.bookingAccount.role)})` : ""}</span></p>` : ""}${receipt.bookedBy?.name ? `<p><strong>Booked by:</strong><span>${escapeHtml(receipt.bookedBy.name)}${receipt.bookedBy.role ? ` (${receipt.bookedBy.role})` : ""}</span></p>` : ""}${receipt.checkedInBy?.name ? `<p><strong>Checked in by:</strong><span>${escapeHtml(receipt.checkedInBy.name)}</span></p>` : ""}${receipt.checkedInAt ? `<p><strong>Checked in:</strong><span>${escapeHtml(new Date(receipt.checkedInAt).toLocaleString())}</span></p>` : ""}${receipt.checkedOutBy?.name ? `<p><strong>Checked out by:</strong><span>${escapeHtml(receipt.checkedOutBy.name)}</span></p>` : ""}${receipt.checkedOutAt ? `<p><strong>Checked out:</strong><span>${escapeHtml(new Date(receipt.checkedOutAt).toLocaleString())}</span></p>` : ""}</section>${fiscalHeader}<hr>${items}<div class="totals-section" style="border-top: 1px solid #111; margin-top: 8px; padding-top: 6px;">${isTaxEnabled ? `<div class="item"><span>Taxable Subtotal</span><strong>GHS ${subtotal.toFixed(2)}</strong></div>` : ""}${levyRowsBlock}<div class="total" style="display: flex; justify-content: space-between; font-size: 14px; font-weight: 700; margin-top: 6px; border-top: ${isTaxEnabled ? "1px solid #111" : "none"}; padding-top: ${isTaxEnabled ? "4px" : "0"};"><span>TOTAL:</span><span>GHS ${grandTotal.toFixed(2)}</span></div>${receipt.balance !== undefined ? `<div class="item" style="color: #c2410c; margin-top: 4px;"><span>Outstanding</span><strong>GHS ${receipt.balance.toFixed(2)}</strong></div>` : ""}</div>${fiscalFooter}<footer class="footer"><p>${escapeHtml(receipt.footer || "Thank you for choosing Kumbisaly Heritage")}</p></footer></main></body></html>`;
  printWindow.document.open();
  printWindow.document.write(markup);
  printWindow.document.close();
  await new Promise<void>((resolve) => {
    const print = () => {
      printWindow.focus();
      printWindow.print();
      window.setTimeout(() => { if (!printWindow.closed) printWindow.close(); resolve(); }, 1000);
    };
    printWindow.addEventListener("afterprint", () => { printWindow.close(); resolve(); }, { once: true });
    if (printWindow.document.readyState === "complete") {
      window.setTimeout(print, 150);
    } else {
      printWindow.addEventListener("load", () => window.setTimeout(print, 150), { once: true });
    }
  });
}
