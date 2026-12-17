import writeXlsxFile, { type Sheet, type FileContent } from "write-excel-file/node";
import { buildExcelSheetData, type ExcelSheetInput } from "./excel-sheet";

/**
 * Generates an .xlsx Buffer on the server using write-excel-file/node
 * without relying on legacy SheetJS (xlsx).
 */
export async function buildExcelBuffer(
  sheets: ExcelSheetInput[],
): Promise<Buffer> {
  const builtSheets: Sheet<FileContent>[] = sheets.map((sheet) => {
    const { data, columns } = buildExcelSheetData(sheet.rows, sheet.columnWidths);
    return {
      sheet: sheet.name.slice(0, 31),
      data,
      columns,
    };
  });

  return writeXlsxFile(builtSheets).toBuffer();
}
