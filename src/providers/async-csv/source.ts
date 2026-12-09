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
}
export type OpenDataSource = (
  context: DocumentGenerationContext,
) => DataSource | Promise<DataSource>;
export function checkCancelled(context: DocumentGenerationContext): void {
  context.signal.throwIfAborted();
}
