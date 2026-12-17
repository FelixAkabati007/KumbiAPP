import writeXlsxFile, { type Sheet, type FileContent } from "write-excel-file/browser";
import { buildExcelSheetData, type ExcelSheetInput } from "./excel-sheet";

export type { ExcelSheetInput } from "./excel-sheet";

/**
 * Generates and downloads an .xlsx workbook in the browser using write-excel-file
 * without relying on legacy SheetJS (xlsx).
 */
export async function downloadExcelWorkbook(
  sheets: ExcelSheetInput[],
  fileName: string,
): Promise<void> {
  const safeName = fileName.endsWith(".xlsx") ? fileName : `${fileName}.xlsx`;
  const builtSheets: Sheet<FileContent>[] = sheets.map((sheet) => {
    const { data, columns } = buildExcelSheetData(sheet.rows, sheet.columnWidths);
    return {
      sheet: sheet.name.slice(0, 31),
      data,
      columns,
    };
  });

  await writeXlsxFile(builtSheets).toFile(safeName);
}
