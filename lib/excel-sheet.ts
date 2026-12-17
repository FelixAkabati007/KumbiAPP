import type { CellObject, Row } from "write-excel-file/browser";

export interface ExcelSheetInput {
  name: string;
  rows: Record<string, unknown>[];
  columnWidths?: number[];
}

function toExcelCell(raw: unknown): CellObject {
  if (typeof raw === "number" && Number.isFinite(raw)) {
    return { type: Number, value: raw };
  }
  if (typeof raw === "boolean") {
    return { type: Boolean, value: raw };
  }
  if (raw instanceof Date && !Number.isNaN(raw.getTime())) {
    return { type: Date, value: raw };
  }
  return { type: String, value: raw === null || raw === undefined ? "" : String(raw) };
}

export function buildExcelSheetData(
  rows: Record<string, unknown>[],
  columnWidths?: number[],
) {
  if (rows.length === 0) {
    return { data: [] as Row[], columns: [] as { width?: number }[] };
  }

  const headers = Object.keys(rows[0]);
  const headerRow: Row = headers.map((header) => ({
    type: String,
    value: header,
    fontWeight: "bold" as const,
  }));

  const dataRows: Row[] = rows.map((row) =>
    headers.map((header) => toExcelCell(row[header])),
  );

  const columns = headers.map((header, index) => {
    if (columnWidths?.[index]) {
      return { width: columnWidths[index] };
    }
    const maxLen = Math.max(
      header.length,
      ...rows.map((r) => String(r[header] ?? "").length),
    );
    return { width: Math.min(Math.max(maxLen + 3, 12), 48) };
  });

  return { data: [headerRow, ...dataRows], columns };
}
