import type { DocumentsApiBase } from "../lib/admin-route";
import { useEffect, useState } from "react";
import type { PDFDocumentProxy } from "pdfjs-dist";
import { documentDownload } from "../lib/client";
import { MAX_PREVIEW_BYTES, readSpreadsheet, type PreviewSheet } from "../lib/preview-spreadsheet";
import { PdfPreview } from "./pdf-preview";
import { SpreadsheetPreview } from "./spreadsheet-preview";

export type PreviewDocument = {
  id: string;
  filename: string;
  format: string;
  byte_size?: number | null;
  file_id?: string | null;
  updated_at?: string | null;
  attempt_count?: number | null;
  version?: string | number | null;
};

/** Embeddable read-only viewer. The parent owns the drawer, title and document actions. */
export function DocumentPreviewPane({ document, apiBase = "/admin/manta/documents" }: { document: PreviewDocument | null; apiBase?: DocumentsApiBase }) {
  if (!document) return null;
  const key = JSON.stringify([apiBase, document.id, document.file_id, document.format, document.updated_at, document.attempt_count, document.version, document.byte_size]);
  return <PreviewContent key={key} document={document} apiBase={apiBase} />;
}

function PreviewContent({ document, apiBase }: { document: PreviewDocument; apiBase: DocumentsApiBase }) {
  const [pdf, setPdf] = useState<PDFDocumentProxy | null>(null);
  const [sheets, setSheets] = useState<PreviewSheet[]>([]);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    let disposePdf: (() => void) | undefined;
    async function load() {
      try {
        const format = document.format.toLowerCase();
        if (!["pdf", "xlsx", "csv"].includes(format)) throw new Error("Preview is available for PDF, XLSX and CSV documents.");
        if ((document.byte_size ?? 0) > MAX_PREVIEW_BYTES) throw new Error("Preview is limited to 20 MiB. Download this document to view it.");
        const blob = await documentDownload(`${apiBase}/${encodeURIComponent(document.id)}/download`);
        if (cancelled) return;
        if (blob.size > MAX_PREVIEW_BYTES) throw new Error("Preview is limited to 20 MiB. Download this document to view it.");
        const bytes = new Uint8Array(await blob.arrayBuffer());
        if (cancelled) return;
        if (format === "pdf") {
          const { loadPreviewPdf } = await import("../lib/preview-pdf.js");
          if (cancelled) return;
          const loaded = loadPreviewPdf(bytes);
          disposePdf = loaded.dispose;
          const result = await loaded.promise;
          if (!cancelled) setPdf(result);
        } else {
          const result = await readSpreadsheet(bytes, format);
          if (!cancelled) setSheets(result);
        }
      } catch (failure) {
        if (!cancelled) setError(failure instanceof Error && failure.message.startsWith("Preview ") ? failure.message : "Unable to preview this document. It may be damaged, encrypted or unsupported. You can still download it.");
      } finally { if (!cancelled) setLoading(false); }
    }
    void load();
    return () => { cancelled = true; disposePdf?.(); };
  }, [document.id, document.format, document.byte_size, apiBase]);

  return <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden" aria-label="Document preview">
    {loading && <div role="status" aria-label="Loading document preview" className="flex min-h-0 flex-1 flex-col gap-3 p-4"><span className="sr-only">Loading document preview</span><div className="h-7 w-48 animate-pulse rounded bg-ui-bg-component" /><div className="min-h-0 flex-1 animate-pulse rounded bg-ui-bg-subtle" /></div>}
    {error && <p role="alert" className="p-4 text-sm text-ui-fg-error">{error}</p>}
    {pdf && !error && <PdfPreview pdf={pdf} onError={setError} />}
    {!loading && !error && sheets.length > 0 && <SpreadsheetPreview sheets={sheets} />}
    {!loading && !error && !pdf && sheets.length === 0 && <p className="p-4 text-sm text-ui-fg-subtle">No visible worksheets.</p>}
  </div>;
}
