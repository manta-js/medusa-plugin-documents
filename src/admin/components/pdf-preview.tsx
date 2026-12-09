import { Minus, Plus } from "@medusajs/icons";
import { IconButton, Select, Tooltip } from "@medusajs/ui";
import { useEffect, useRef, useState } from "react";
import type { PDFDocumentProxy, PDFPageProxy, RenderTask } from "pdfjs-dist";
import { nearestPdfPages, pdfPageLayout } from "../lib/preview-pdf-layout";

type PageSize = { width: number; height: number };

/** Every page has a lightweight scroll placeholder. Only nearby pages own canvases. */
export function PdfPreview({ pdf, onError }: { pdf: PDFDocumentProxy; onError: (message: string) => void }) {
  const viewport = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [pixelRatio, setPixelRatio] = useState(1);
  const [size, setSize] = useState<PageSize | null>(null);
  const [zoom, setZoom] = useState<number | null>(null);
  const [active, setActive] = useState<number[]>([1, 2]);
  const fail = useRef(onError);
  fail.current = onError;

  useEffect(() => {
    // Browser zoom and moving between screens can change backing pixel density.
    const update = () => setPixelRatio(window.devicePixelRatio || 1);
    update();
    const density = window.matchMedia(`(resolution: ${window.devicePixelRatio || 1}dppx)`);
    density.addEventListener("change", update);
    window.addEventListener("resize", update);
    return () => { density.removeEventListener("change", update); window.removeEventListener("resize", update); };
  }, [pixelRatio]);

  useEffect(() => {
    let cancelled = false;
    void pdf.getPage(1).then((page) => {
      if (!cancelled) setSize(page.getViewport({ scale: 1 }));
    }).catch(() => { if (!cancelled) fail.current("Unable to render this PDF page. Download the document to view it."); });
    return () => { cancelled = true; };
  }, [pdf]);

  useEffect(() => {
    const root = viewport.current;
    if (!root) return;
    const measure = () => setWidth(Math.max(1, root.clientWidth - 16));
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(root);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const root = viewport.current;
    if (!root || !size) return;
    const nearby = new Set<Element>();
    let frame = 0;
    const update = () => {
      frame = 0;
      const bounds = root.getBoundingClientRect();
      const center = (bounds.top + bounds.bottom) / 2;
      const next = nearestPdfPages(Array.from(nearby, (element) => {
        const rect = element.getBoundingClientRect();
        return { page: Number(element.getAttribute("data-pdf-page")), distance: Math.abs((rect.top + rect.bottom) / 2 - center) };
      }));
      setActive((current) => current.length === next.length && current.every((page, index) => page === next[index]) ? current : next);
    };
    const schedule = () => { if (!frame) frame = requestAnimationFrame(update); };
    const observer = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        if (entry.isIntersecting) nearby.add(entry.target);
        else nearby.delete(entry.target);
      }
      schedule();
    }, { root, rootMargin: "100% 0px" });
    root.querySelectorAll("[data-pdf-page]").forEach((page) => observer.observe(page));
    root.addEventListener("scroll", schedule, { passive: true });
    return () => { observer.disconnect(); root.removeEventListener("scroll", schedule); cancelAnimationFrame(frame); };
  }, [pdf, size]);

  const scale = size && width ? pdfPageLayout(size, width, zoom).scale : 1;
  const options = Array.from(new Set([0.5, 0.75, 1, 1.25, 1.5, 2, ...(zoom === null ? [] : [zoom])])).sort((a, b) => a - b);
  const changeZoom = (delta: number) => setZoom(Math.min(2, Math.max(0.25, Math.round((zoom ?? scale) * 100 + delta * 100) / 100)));
  return <>
    <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 px-3 py-2" role="group" aria-label="PDF controls">
      <span className="text-sm tabular-nums text-ui-fg-subtle">{pdf.numPages} {pdf.numPages === 1 ? "page" : "pages"}</span>
      <div className="flex items-center gap-1">
        <Tooltip content="Zoom out"><IconButton type="button" size="small" variant="transparent" aria-label="Zoom out" disabled={scale <= 0.25} onClick={() => changeZoom(-0.25)}><Minus /></IconButton></Tooltip>
        <Select size="small" value={zoom === null ? "fit" : String(zoom)} onValueChange={(value) => setZoom(value === "fit" ? null : Number(value))}>
          <Select.Trigger className="w-28" aria-label="PDF zoom"><Select.Value /></Select.Trigger>
          <Select.Content><Select.Item value="fit">Fit width</Select.Item>{options.map((value) => <Select.Item key={value} value={String(value)}>{Math.round(value * 100)}%</Select.Item>)}</Select.Content>
        </Select>
        <Tooltip content="Zoom in"><IconButton type="button" size="small" variant="transparent" aria-label="Zoom in" disabled={scale >= 2} onClick={() => changeZoom(0.25)}><Plus /></IconButton></Tooltip>
      </div>
    </div>
    <div ref={viewport} className="min-h-0 min-w-0 flex-1 overflow-auto bg-ui-bg-subtle p-2" tabIndex={0} aria-label="PDF page scroll area">
      {size && width > 0 ? <div className="flex min-w-full w-max flex-col items-center gap-2">{Array.from({ length: pdf.numPages }, (_, index) => <PdfPage key={index + 1} pdf={pdf} number={index + 1} fallback={size} width={width} zoom={zoom} pixelRatio={pixelRatio} active={active.includes(index + 1)} onError={onError} />)}</div> : <div role="status" className="h-96 animate-pulse bg-ui-bg-component"><span className="sr-only">Loading PDF pages</span></div>}
    </div>
  </>;
}

function PdfPage({ pdf, number, fallback, width, zoom, pixelRatio, active, onError }: { pdf: PDFDocumentProxy; number: number; fallback: PageSize; width: number; zoom: number | null; pixelRatio: number; active: boolean; onError: (message: string) => void }) {
  const [size, setSize] = useState(fallback);
  const layout = pdfPageLayout(size, width, zoom);
  return <div data-pdf-page={number} role="img" aria-label={`PDF page ${number} of ${pdf.numPages}`} className="relative shrink-0 bg-white" style={{ width: layout.width, height: layout.height }}>
    {active && <PdfCanvas key={`${width}:${zoom}`} pdf={pdf} number={number} width={width} zoom={zoom} pixelRatio={pixelRatio} onSize={setSize} onError={onError} />}
  </div>;
}

function PdfCanvas({ pdf, number, width, zoom, pixelRatio, onSize, onError }: { pdf: PDFDocumentProxy; number: number; width: number; zoom: number | null; pixelRatio: number; onSize: (size: PageSize) => void; onError: (message: string) => void }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [rendering, setRendering] = useState(true);
  useEffect(() => {
    const target = canvas.current;
    if (!target) return;
    setRendering(true);
    let cancelled = false;
    let task: RenderTask | undefined;
    let page: PDFPageProxy | undefined;
    void pdf.getPage(number).then(async (result) => {
      page = result;
      if (cancelled) return;
      const base = result.getViewport({ scale: 1 });
      onSize({ width: base.width, height: base.height });
      const layout = pdfPageLayout(base, width, zoom, pixelRatio);
      const renderViewport = result.getViewport({ scale: layout.renderScale });
      target.width = Math.min(4096, Math.ceil(renderViewport.width));
      target.height = Math.min(4096, Math.ceil(renderViewport.height));
      task = result.render({ canvas: target, viewport: renderViewport });
      await task.promise;
      if (!cancelled) setRendering(false);
    }).catch(() => {
      if (!cancelled) onError("Unable to render this PDF page. Download the document to view it.");
    }).finally(() => { if (cancelled) page?.cleanup(); });
    return () => {
      cancelled = true;
      task?.cancel();
      // Release backing pixels as soon as the page leaves the render window.
      target.width = 0;
      target.height = 0;
      if (!task) page?.cleanup();
      else void task.promise.catch(() => undefined).finally(() => page?.cleanup());
    };
  }, [pdf, number, width, zoom, pixelRatio, onSize, onError]);
  return <><canvas ref={canvas} aria-hidden="true" className="block h-full w-full" />{rendering && <span role="status" className="absolute inset-0 animate-pulse bg-ui-bg-component"><span className="sr-only">Rendering page {number}</span></span>}</>;
}
