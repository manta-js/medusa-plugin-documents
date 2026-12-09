import { getDocument, PDFWorker } from "pdfjs-dist";
import workerSource from "pdfjs-dist/build/pdf.worker.min.mjs?raw";

/** Bundle the matching worker in the plugin, without public URLs or CDN requests. */
export function loadPreviewPdf(data: Uint8Array) {
  const url = URL.createObjectURL(new Blob([workerSource], { type: "text/javascript" }));
  let port: Worker;
  try { port = new Worker(url, { type: "module", name: "documents-pdf-preview" }); }
  catch (error) { URL.revokeObjectURL(url); throw error; }
  const worker = PDFWorker.create({ port });
  const task = getDocument({
    data, worker, disableWorkerRendering: true, useWorkerFetch: false, useWasm: false,
    maxImageSize: 16_000_000, canvasMaxAreaInBytes: 64_000_000,
  });
  let disposed = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let onError: () => void;
  const failure = new Promise<never>((_, reject) => {
    onError = () => reject(new Error("PDF preview worker could not load"));
    port.addEventListener("error", onError);
    timer = setTimeout(() => reject(new Error("PDF preview timed out")), 45_000);
  });
  function dispose() {
    if (disposed) return;
    disposed = true;
    clearTimeout(timer);
    port.removeEventListener("error", onError);
    // A worker blocked by CSP may never answer PDF.js's teardown message.
    let released = false;
    const release = () => {
      if (released) return;
      released = true;
      worker.destroy(); port.terminate(); URL.revokeObjectURL(url);
    };
    const fallback = setTimeout(release, 1000);
    void task.destroy().catch(() => undefined).finally(() => { clearTimeout(fallback); release(); });
  }
  const promise = Promise.race([task.promise, failure]).then((pdf) => {
    clearTimeout(timer);
    return pdf;
  }, (error) => { dispose(); throw error; });
  return { promise, dispose };
}
