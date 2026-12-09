/** Display zoom is independent of the bounded backing canvas resolution. */
export function pdfPageLayout(size: { width: number; height: number }, viewportWidth: number, zoom: number | null) {
  const scale = zoom ?? viewportWidth / size.width;
  return {
    width: size.width * scale,
    height: size.height * scale,
    scale,
    renderScale: Math.min(scale, 4096 / Math.max(size.width, size.height)),
  };
}

/** Retain only the closest canvases, even when many short pages intersect. */
export function nearestPdfPages(pages: { page: number; distance: number }[]) {
  return [...pages].sort((a, b) => a.distance - b.distance || a.page - b.page).slice(0, 4).map(({ page }) => page);
}
