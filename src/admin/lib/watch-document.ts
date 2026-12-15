import { documentsBasePath, rememberDocumentBase, documentBase, documentApiBase, type DocumentsBasePath } from "./admin-route";
import { documentsSdk, type DocumentRequestOptions } from "./client";
import type { DocumentRecord } from "./document-record";
import { createDocumentWatcher } from "./completion-watcher";

declare const __BASE__: string | undefined;

let toast: typeof import("@medusajs/ui").toast | undefined;
let toastModule: Promise<typeof import("@medusajs/ui")> | undefined;

function openDocuments(documentId: string, basePath: DocumentsBasePath) {
  // Medusa's Admin basename precedes the route. Preserve it when navigating in the SPA.
  const base = (typeof __BASE__ === "undefined" ? "/app" : __BASE__ ?? "/app").replace(/\/$/, "");
  window.history.pushState(null, "", `${base}${basePath}?q=${encodeURIComponent(documentId)}`);
  window.dispatchEvent(new PopStateEvent("popstate"));
}
const watch = createDocumentWatcher({
  request: <T>(path: string) => documentsSdk.client.fetch<T>(path, { signal: AbortSignal.timeout(15000) }),
  wait: milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds)),
  now: Date.now,
  notify: document => {
    if (!toast) return;
    const originBasePath = documentBase(document.id, document.requested_at ?? "");
    const options = { id: `document:${document.id}:${document.requested_at}`, description: document.filename, action: { label: "Open Documents", altText: "Open Documents", onClick: () => openDocuments(document.id, originBasePath) } };
    if (document.status === "ready") toast.success("Document ready", options);
    if (document.status === "failed") toast.error("Generation failed", options);
    if (document.status === "cancelled") toast.success("Generation cancelled", options);
  },
});

/** Follow the accepted document generation for this Admin session, including after SPA navigation.
 * Resolves on completion or after a bounded observation period. It does not survive a full reload.
 */
export async function watchDocument(document: Pick<DocumentRecord, "id" | "requested_at">, options: DocumentRequestOptions = {}): Promise<void> {
  const { id: jobId, requested_at: requestedAt } = document;
  if (!jobId || !requestedAt || options.completionToasts === false || typeof window === "undefined") return;
  rememberDocumentBase(jobId, requestedAt, documentsBasePath(options.documentsBasePath));
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    // Use the same ESM UI store as the native Admin Toaster before checking the actor.
    const ui = await Promise.race([
      toastModule ??= import("@medusajs/ui"),
      new Promise<never>((_, reject) => { timeout = setTimeout(() => reject(new Error("Document toast UI timed out")), 15000); }),
    ]);
    toast = ui.toast;
    clearTimeout(timeout);
    await watch(jobId, requestedAt, documentApiBase(documentBase(jobId, requestedAt)));
  } catch { /* Optional UI loading must not affect the accepted document request. */ }
  finally { clearTimeout(timeout); }
}
