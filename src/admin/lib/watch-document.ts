import { toast } from "@medusajs/ui";
import { documentsSdk, type DocumentRequestOptions } from "./client";
import { createDocumentWatcher } from "./completion-watcher";

declare const __BASE__: string | undefined;

function openDocuments(documentId: string) {
  // Medusa's Admin basename precedes the route. Preserve it when navigating in the SPA.
  const base = (typeof __BASE__ === "undefined" ? "/app" : __BASE__ ?? "/app").replace(/\/$/, "");
  window.history.pushState(null, "", `${base}/documents?q=${encodeURIComponent(documentId)}`);
  window.dispatchEvent(new PopStateEvent("popstate"));
}
const watch = createDocumentWatcher({
  request: <T>(path: string) => documentsSdk.client.fetch<T>(path, { signal: AbortSignal.timeout(15000) }),
  wait: milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds)),
  now: Date.now,
  notify: document => {
    const options = { id: `document:${document.id}:${document.requested_at}`, description: document.filename, action: { label: "Open Documents", altText: "Open Documents", onClick: () => openDocuments(document.id) } };
    if (document.status === "ready") toast.success("Document ready", options);
    if (document.status === "failed") toast.error("Generation failed", options);
    if (document.status === "cancelled") toast.success("Generation cancelled", options);
  },
});

/** Follow a submitted job for this Admin session, including after SPA navigation.
 * Resolves on completion or after a bounded observation period. It does not survive a full reload.
 */
export function watchDocument(jobId: string, options: DocumentRequestOptions = {}): Promise<void> {
  return options.completionToasts === false || typeof window === "undefined" ? Promise.resolve() : watch(jobId);
}
