import { stat } from "node:fs/promises";
import type { DocumentGenerationContext } from "../../lib/job-types";
export type Cell = string | number | boolean | Date | null | undefined;
export interface DataRow {
  values: Cell[];
  images?: {
    path: string;
    extension: "png" | "jpeg" | "gif";
    column: number;
    width?: number;
    height?: number;
  }[];
}
export interface DataSource {
  columns: string[];
  rows: AsyncIterable<DataRow> | Iterable<DataRow>;
  /** Optional snapshot count, not a query performed by the provider. */
  total?: number;
}
export type OpenDataSource = (
  context: DocumentGenerationContext,
) => DataSource | Promise<DataSource>;

/** Server-owned budgets. Source JSON bytes exclude image file bytes, which
 * have their own budget. These do not promise constant renderer memory.
 */
export interface DataSourceLimits {
  maxRows?: number;
  maxColumns?: number;
  maxCellBytes?: number;
  maxRowBytes?: number;
  maxSourceBytes?: number;
  maxImages?: number;
  maxImageBytes?: number;
  maxImageBytesTotal?: number;
}
const defaults: Required<DataSourceLimits> = {
  maxRows: 100_000,
  maxColumns: 1024,
  maxCellBytes: 1024 * 1024,
  maxRowBytes: 8 * 1024 * 1024,
  maxSourceBytes: 256 * 1024 * 1024,
  maxImages: 10_000,
  maxImageBytes: 512 * 1024,
  maxImageBytesTotal: 256 * 1024 * 1024,
};
export function sourceLimits(value: DataSourceLimits = {}): Readonly<Required<DataSourceLimits>> {
  if (!value || typeof value !== "object" || Array.isArray(value)
    || Object.keys(value).some(key => !Object.hasOwn(defaults, key))) throw new Error("Invalid document source limits");
  const limits = { ...defaults, ...value };
  if (Object.values(limits).some(limit => !Number.isSafeInteger(limit) || limit < 0)) throw new Error("Invalid document source limit");
  return Object.freeze(limits);
}
export function checkCancelled(context: DocumentGenerationContext): void {
  context.signal.throwIfAborted();
}
/** Stop waiting promptly. The trusted source must also use the signal to stop
 * its database/network work; an arbitrary JavaScript promise cannot be killed.
 */
export function abortableSource<T>(promise: PromiseLike<T> | T, signal: AbortSignal): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const abort = () => reject(signal.reason);
    signal.addEventListener("abort", abort, { once: true });
    Promise.resolve(promise).then(resolve, reject).finally(() => signal.removeEventListener("abort", abort));
    if (signal.aborted) abort();
  });
}
function limit(message: string): never {
  throw Object.assign(new Error(`Document source ${message}`), { code: "DOCUMENT_SOURCE_LIMIT" });
}

/** Open a fresh source for each attempt. Iterators and executable callbacks
 * remain in trusted worker code, never in the persisted job input.
 */
export async function openBoundedSource(
  open: OpenDataSource,
  context: DocumentGenerationContext,
  limits: Readonly<Required<DataSourceLimits>>,
  images: "allow" | "ignore" | "reject" = "allow",
): Promise<DataSource> {
  checkCancelled(context);
  const source = await abortableSource(open(context), context.signal);
  checkCancelled(context);
  if (!source || !Array.isArray(source.columns) || source.columns.length > limits.maxColumns) limit("column limit exceeded");
  const total = source.total;
  if (total !== undefined && (!Number.isSafeInteger(total) || total < 0 || total > limits.maxRows)) limit("row limit exceeded");
  const columns = [...source.columns];
  let bytes = 2;
  for (const column of columns) {
    if (typeof column !== "string") throw new Error("Document source headers must be strings");
    if (Buffer.byteLength(column) > limits.maxCellBytes) limit("cell byte limit exceeded");
    bytes += Buffer.byteLength(JSON.stringify(column)) + 1;
    if (bytes > limits.maxRowBytes || bytes > limits.maxSourceBytes) limit("header byte limit exceeded");
  }
  const rows = source.rows;
  const asynchronous = rows && (rows as AsyncIterable<DataRow>)[Symbol.asyncIterator];
  const synchronous = rows && (rows as Iterable<DataRow>)[Symbol.iterator];
  if (!rows || (typeof asynchronous !== "function" && typeof synchronous !== "function")) throw new Error("Document source rows must be iterable");
  let count = 0, imageCount = 0, imageBytes = 0;
  async function* bounded(): AsyncGenerator<DataRow> {
    const iterator: AsyncIterator<DataRow> | Iterator<DataRow> = typeof asynchronous === "function"
      ? asynchronous.call(rows) : synchronous.call(rows);
    let done = false;
    try {
      for (;;) {
        checkCancelled(context);
        const next = await abortableSource(iterator.next(), context.signal);
        if (next.done) { done = true; if (total !== undefined && count !== total) throw new Error("Document source total does not match its rows"); break; }
        if (++count > limits.maxRows) limit("row limit exceeded");
        if (total !== undefined && count > total) throw new Error("Document source total does not match its rows");
        const row = next.value;
        if (!row || !Array.isArray(row.values) || row.values.length > limits.maxColumns) limit("column limit exceeded");
        const values = [...row.values];
        // Include the row envelope; the extra separator per item makes the
        // accounting an upper bound on this transport representation.
        let rowBytes = Buffer.byteLength('{"values":[]}');
        for (const cell of values) {
          if (cell !== null && cell !== undefined && typeof cell !== "string" && typeof cell !== "number" && typeof cell !== "boolean" && !(cell instanceof Date)) throw new Error("Document source cells must be scalar values or dates");
          if ((typeof cell === "number" && !Number.isFinite(cell)) || (cell instanceof Date && !Number.isFinite(cell.getTime()))) throw new Error("Document source cells must be finite values");
          const encoded = JSON.stringify(cell ?? null);
          if (Buffer.byteLength(typeof cell === "string" ? cell : encoded) > limits.maxCellBytes) limit("cell byte limit exceeded");
          rowBytes += Buffer.byteLength(encoded) + 1;
          if (rowBytes > limits.maxRowBytes) limit("row byte limit exceeded");
        }
        const imageRows = images === "ignore" ? [] : row.images;
        if (imageRows !== undefined && !Array.isArray(imageRows)) throw new Error("Document source images must be an array");
        if (images === "reject" && imageRows?.length) throw new Error("XLSX images are not supported in streaming mode");
        if (imageRows?.length) rowBytes += Buffer.byteLength(',"images":[]');
        const copiedImages: NonNullable<DataRow["images"]> = [];
        for (const original of imageRows ?? []) {
          const image = { ...original };
          if (typeof image.path !== "string" || !["png", "jpeg", "gif"].includes(image.extension)
            || !Number.isSafeInteger(image.column) || image.column < 0 || image.column >= limits.maxColumns
            || [image.width, image.height].some(value => value !== undefined && (!Number.isFinite(value) || value <= 0))) throw new Error("Invalid document source image");
          if (++imageCount > limits.maxImages) limit("image count limit exceeded");
          if (Buffer.byteLength(image.path) > limits.maxCellBytes) limit("image path byte limit exceeded");
          const info = await abortableSource(stat(image.path), context.signal);
          if (!info.isFile()) throw new Error("Document source image must be a file");
          imageBytes += info.size;
          if (info.size > limits.maxImageBytes || imageBytes > limits.maxImageBytesTotal) limit("image byte limit exceeded");
          rowBytes += Buffer.byteLength(JSON.stringify(image)) + 1;
          if (rowBytes > limits.maxRowBytes) limit("row byte limit exceeded");
          copiedImages.push(image);
        }
        bytes += rowBytes;
        if (bytes > limits.maxSourceBytes) limit("total byte limit exceeded");
        yield { values, ...(copiedImages.length ? { images: copiedImages } : {}) };
      }
    } finally {
      if (!done && iterator.return) {
        // A blocked source must not hold cancellation hostage. Observe cleanup
        // failure; the source itself owns stopping its underlying I/O.
        try { void Promise.resolve(iterator.return()).catch(() => {}); } catch { /* Source already failed. */ }
      }
    }
  }
  return { columns, rows: bounded(), ...(total !== undefined ? { total } : {}) };
}
