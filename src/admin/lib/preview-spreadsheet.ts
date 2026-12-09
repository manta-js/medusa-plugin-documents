export const MAX_PREVIEW_BYTES = 20 * 1024 * 1024;
export const MAX_ROWS = 500;
export const MAX_COLUMNS = 100;
export type PreviewImage = { row: number; column: number; src?: string; width: number; height: number; unsupported?: boolean };
export type PreviewStyle = { bold?: boolean; background?: string; color?: string; numeric?: boolean };
export type PreviewSheet = { name: string; rows: string[][]; columns: number; truncated: boolean;
  /** Rows retain source positions. Only a complete, unique, nonempty string first row is a header. */
  headerRow?: number; headers?: string[]; widths?: number[]; rowHeights?: number[];
  images?: PreviewImage[]; styles?: Record<string, PreviewStyle> };
function headerInfo(rows: string[][], columns: number, eligible = true): Pick<PreviewSheet, "headerRow" | "headers"> {
  const first = rows[0];
  if (!eligible || !first || !columns || first.length !== columns || first.some(value => !value.trim()) || new Set(first).size !== columns) return {};
  return { headerRow: 0, headers: first };
}
export function columnLetter(index: number): string {
  let value = index + 1, result = "";
  while (value > 0) { result = String.fromCharCode(65 + (value - 1) % 26) + result; value = Math.floor((value - 1) / 26); }
  return result;
}

/** A bounded RFC-style CSV parser. Values remain literal text, including formulas. */
export function parseCsv(input: string): PreviewSheet {
  input = input.replace(/^\uFEFF/, "");
  // Count separators only outside quoted fields on the first logical row.
  const counts = { ",": 0, ";": 0, "\t": 0 };
  let quoted = false;
  for (let i = 0; i < input.length; i++) {
    const c = input[i];
    if (c === '"') { if (quoted && input[i + 1] === '"') i++; else quoted = !quoted; }
    else if (!quoted && (c === '\r' || c === '\n')) break;
    else if (!quoted && c in counts) counts[c as keyof typeof counts]++;
  }
  const separator = Object.entries(counts).sort((a, b) => b[1] - a[1])[0][0];
  const rows: string[][] = [];
  let row: string[] = [], cell = "", inQuote = false, closedQuote = false, columns = 0, truncated = false;
  const addCell = () => { if (row.length < MAX_COLUMNS) row.push(cell.slice(0, 10000)); else truncated = true; cell = ""; closedQuote = false; };
  const addRow = () => { addCell(); columns = Math.max(columns, row.length); rows.push(row); row = []; };
  for (let i = 0; i < input.length; i++) {
    const c = input[i];
    if (inQuote) {
      if (c === '"') { if (input[i + 1] === '"') { if (cell.length < 10000) cell += '"'; else truncated = true; i++; } else { inQuote = false; closedQuote = true; } }
      else if (cell.length < 10000) cell += c; else truncated = true;
    } else if (c === separator) addCell();
    else if (c === '\r' || c === '\n') {
      if (c === '\r' && input[i + 1] === '\n') i++;
      addRow();
      if (rows.length === MAX_ROWS) { truncated ||= i < input.length - 1; break; }
    } else if (c === '"' && !cell && !closedQuote) inQuote = true;
    else { if (closedQuote || c === '"') throw new Error("Malformed CSV quoting"); if (cell.length < 10000) cell += c; else truncated = true; }
  }
  if (inQuote) throw new Error("Malformed CSV quoting");
  if (rows.length < MAX_ROWS && (cell || row.length || closedQuote)) addRow();
  return { name: "CSV", rows, columns, truncated, ...headerInfo(rows, columns) };
}

function cellText(value: unknown): string {
  if (value == null) return "";
  if (value instanceof Date) return value.toISOString();
  if (typeof value !== "object") return String(value).slice(0, 10000);
  const v = value as Record<string, unknown>;
  if ("formula" in v || "sharedFormula" in v) return cellText(v.result);
  if (Array.isArray(v.richText)) return v.richText.map((item) => cellText(item.text)).join("").slice(0, 10000);
  if ("text" in v) return cellText(v.text);
  if ("error" in v) return cellText(v.error);
  return "";
}

// Preflight ZIP metadata before ExcelJS allocates worksheet XML and shared strings.
// This bounds declared expansion; it is not a sandbox for deliberately false ZIP metadata.
function checkXlsxArchive(bytes: Uint8Array): void {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const invalid = () => { throw new Error("Unsupported XLSX archive"); };
  let end = -1;
  for (let offset = bytes.length - 22; offset >= Math.max(0, bytes.length - 65557); offset--) {
    if (view.getUint32(offset, true) === 0x06054b50 && offset + 22 + view.getUint16(offset + 20, true) === bytes.length) { end = offset; break; }
  }
  if (end < 0) return invalid();
  const count = view.getUint16(end + 10, true);
  const size = view.getUint32(end + 12, true);
  let offset = view.getUint32(end + 16, true);
  if (view.getUint16(end + 4, true) || view.getUint16(end + 6, true) || count !== view.getUint16(end + 8, true) || count === 0xffff || count > 2000 || offset + size !== end) return invalid();
  let expanded = 0;
  for (let entry = 0; entry < count; entry++) {
    if (offset + 46 > end || view.getUint32(offset, true) !== 0x02014b50) return invalid();
    const length = view.getUint32(offset + 24, true);
    expanded += length;
    if (length > 16 * 1024 * 1024 || expanded > 64 * 1024 * 1024) throw new Error("Preview XLSX expansion exceeds 16 MiB per entry or 64 MiB total. Download this document to view it.");
    const method = view.getUint16(offset + 10, true);
    if (view.getUint16(offset + 8, true) & 1 || (method !== 0 && method !== 8)) return invalid();
    offset += 46 + view.getUint16(offset + 28, true) + view.getUint16(offset + 30, true) + view.getUint16(offset + 32, true);
  }
  if (offset !== end) return invalid();
}

export async function readSpreadsheet(bytes: Uint8Array, format: string): Promise<PreviewSheet[]> {
  if (bytes.byteLength > MAX_PREVIEW_BYTES) throw new Error("Preview is limited to 20 MiB. Download this document to view it.");
  if (format.toLowerCase() === "csv") return [parseCsv(new TextDecoder("utf-8", { fatal: true }).decode(bytes))];
  checkXlsxArchive(bytes);
  const { default: ExcelJS } = await import("exceljs");
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(bytes as never);
  let imageCount = 0, imageBytes = 0, decodedImagePixels = 0;
  return workbook.worksheets.slice(0, 16).map((sheet) => {
    const columns = Math.min(sheet.columnCount, MAX_COLUMNS);
    const styles: Record<string, PreviewStyle> = {};
    let clippedText = false;
    const rows = Array.from({ length: Math.min(sheet.rowCount, MAX_ROWS) }, (_, index) =>
      Array.from({ length: columns }, (_, col) => {
        const cell = sheet.getCell(index + 1, col + 1);
        clippedText ||= textClipped(cell.value);
        styles[`${index}:${col}`] = { bold: cell.font?.bold, background: safeColor(cell.fill?.type === "pattern" ? cell.fill.fgColor?.argb : undefined), color: safeColor(cell.font?.color?.argb), numeric: typeof cell.value === "number" };
        return numberText(cell.value, cell.numFmt);
      }));
    let truncated = clippedText || sheet.rowCount > MAX_ROWS || sheet.columnCount > MAX_COLUMNS || workbook.worksheets.length > 16;
    const images: PreviewImage[] = [];
    for (const anchor of sheet.getImages()) {
      const row = anchor.range.tl.nativeRow, column = anchor.range.tl.nativeCol;
      if (row >= rows.length || column >= columns) { truncated = true; continue; }
      if (++imageCount > 100) { truncated = true; continue; }
      const image = workbook.getImage(Number(anchor.imageId));
      const bytes = image?.buffer ? new Uint8Array(image.buffer as unknown as ArrayBuffer) : undefined;
      const ext = (anchor.range as unknown as { ext?: {width:number; height:number} }).ext;
      const width = Math.min(320, Math.max(16, ext?.width ?? 96));
      const height = Math.min(320, Math.max(16, ext?.height ?? 96));
      if (bytes && bytes.length <= 512 * 1024) imageBytes += bytes.length;
      if (!bytes || bytes.length > 512 * 1024 || imageBytes > 8 * 1024 * 1024) { images.push({row, column, width, height, unsupported:true}); continue; }
      const extension = String(image.extension) === "jpg" ? "jpeg" : image.extension;
      const pixels = imagePixels(bytes, extension);
      if (!pixels || decodedImagePixels + pixels > 32_000_000) { images.push({row, column, width, height, unsupported:true}); continue; }
      decodedImagePixels += pixels;
      let binary = "";
      for (let offset = 0; offset < bytes.length; offset += 8192) binary += String.fromCharCode(...bytes.subarray(offset, offset + 8192));
      images.push({ row, column, width, height, src: `data:image/${extension};base64,${btoa(binary)}` });
    }
    const eligible = Array.from({length: columns}, (_, col) => sheet.getCell(1, col + 1).value).every(value => typeof value === "string");
    return { name: sheet.name, rows, columns, truncated, ...headerInfo(rows, columns, eligible), images, styles,
      widths: Array.from({length:columns}, (_, col) => Math.min(480, Math.max(80, (sheet.getColumn(col + 1).width ?? 16) * 7))),
      rowHeights: rows.map((_, row) => Math.min(440, Math.max(36, (sheet.getRow(row + 1).height ?? 24) / 0.75))) };
  });
}
function safeColor(value: string | undefined) { return value && /^[A-Fa-f0-9]{8}$/.test(value) ? `#${value.slice(2)}` : undefined; }
function numberText(value: unknown, format: string): string {
  if (value && typeof value === "object" && ("formula" in value || "sharedFormula" in value)) return numberText((value as {result?:unknown}).result, format);
  if (typeof value !== "number" || !Number.isFinite(value)) return cellText(value);
  // Deliberately support only common decimal/currency formats, never evaluate formulas.
  const decimals = /0\.(0{1,6})/.exec(format)?.[1].length;
  if (decimals === undefined) return cellText(value);
  const currency = /[$€£¥]/.exec(format)?.[0];
  const result = value.toLocaleString("en-US", { minimumFractionDigits: decimals, maximumFractionDigits: decimals, useGrouping: format.includes("#,##") });
  return currency ? `${currency}${result}` : result;
}
function imagePixels(bytes: Uint8Array, extension: string): number {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let width = 0, height = 0;
  if (extension === "png") {
    if (bytes.length < 33 || [137,80,78,71,13,10,26,10].some((value,index) => bytes[index] !== value) || view.getUint32(8) !== 13 || view.getUint32(12) !== 0x49484452 || view.getUint32(bytes.length - 8) !== 0x49454e44) return 0;
    width = view.getUint32(16); height = view.getUint32(20);
  } else if (extension === "jpeg") {
    if (bytes.length < 4 || bytes[0] !== 255 || bytes[1] !== 216 || bytes.at(-2) !== 255 || bytes.at(-1) !== 217) return 0;
    for (let offset = 2; offset + 4 <= bytes.length;) {
      if (bytes[offset++] !== 255) break;
      while (bytes[offset] === 255) offset++;
      if (offset + 3 > bytes.length) break;
      const marker = bytes[offset++];
      if (marker === 0xda || marker === 0xd9) break;
      const length = view.getUint16(offset);
      if (length < 2 || offset + length > bytes.length) break;
      if ([0xc0,0xc1,0xc2,0xc3,0xc5,0xc6,0xc7,0xc9,0xca,0xcb,0xcd,0xce,0xcf].includes(marker) && length >= 8) { height = view.getUint16(offset + 3); width = view.getUint16(offset + 5); break; }
      offset += length;
    }
  } else return 0;
  return width > 0 && height > 0 && width <= 4096 && height <= 4096 && width * height <= 16_000_000 ? width * height : 0;
}

function textClipped(value: unknown): boolean {
  if (typeof value === "string") return value.length > 10000;
  if (!value || typeof value !== "object" || value instanceof Date) return false;
  const cell = value as Record<string, unknown>;
  if ("formula" in cell || "sharedFormula" in cell) return textClipped(cell.result);
  if (Array.isArray(cell.richText)) return cell.richText.reduce((length, part) => length + String(part.text ?? "").length, 0) > 10000;
  return textClipped(cell.text);
}
