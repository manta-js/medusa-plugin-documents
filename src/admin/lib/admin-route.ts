export type DocumentsBasePath = "/documents" | "/b2b/documents";
declare const __BASE__: string | undefined;
export function documentsBasePath(requested?: DocumentsBasePath, pathname?: string): DocumentsBasePath {
 if (requested === "/documents" || requested === "/b2b/documents") return requested;
 const base = (typeof __BASE__ === "undefined" ? "/app" : __BASE__ ?? "/app").replace(/\/$/, "");
 const current = pathname ?? (typeof window === "undefined" ? "" : window.location.pathname ?? "");
 const relative = base && (current === base || current.startsWith(base + "/")) ? current.slice(base.length) : current;
 return /^\/b2b(?:\/|$)/.test(relative) ? "/b2b/documents" : "/documents";
}
const origins = new Map<string, DocumentsBasePath>();
export function rememberDocumentBase(id: string, requestedAt: string, base: DocumentsBasePath): DocumentsBasePath {
 const key = JSON.stringify([id, requestedAt]);
 if (!origins.has(key)) {
  origins.set(key, base);
  if (origins.size > 500) origins.delete(origins.keys().next().value!);
 }
 return origins.get(key)!;
}
export function documentBase(id: string, requestedAt: string): DocumentsBasePath { return origins.get(JSON.stringify([id, requestedAt])) ?? "/documents"; }

export type DocumentsApiBase = "/admin/manta/documents" | "/admin/b2b/documents";
export function documentApiBase(base: DocumentsBasePath): DocumentsApiBase { return base === "/b2b/documents" ? "/admin/b2b/documents" : "/admin/manta/documents"; }
