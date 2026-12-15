import type { DocumentRecord } from "./document-record";

type WatchDependencies = {
  request: <T>(path: string) => Promise<T>;
  notify: (document: DocumentRecord) => void | Promise<void>;
  wait: (milliseconds: number) => Promise<void>;
  now: () => number;
};
type DocumentApiBase = "/admin/manta/documents" | "/admin/b2b/documents";
const terminal = new Set(["ready", "failed", "cancelled"]);
const maxDuration = 30 * 60 * 1000;

/** A bounded, actor-scoped subscription, independent of any mounted page. */
export function createDocumentWatcher(dependencies: WatchDependencies) {
  const active = new Map<string, Promise<void>>();
  const completed = new Set<string>();
  const actor = async () => (await dependencies.request<{ user?: { id?: string } }>("/admin/users/me")).user?.id;
  return async function watchDocument(jobId: string, expectedRequestedAt?: string, api: DocumentApiBase = "/admin/manta/documents"): Promise<void> {
    if (!jobId) return;
    try {
      const actorId = await actor();
      if (!actorId) return;
      const key = `${actorId}:${jobId}:${api}`;
      const existing = active.get(key);
      if (existing) {
        await existing;
        // A retry can have been accepted while the previous generation was finishing.
        if (active.get(key) === existing) active.delete(key);
        return await watchDocument(jobId, expectedRequestedAt, api);
      }
      const subscription = (async () => {
        const settings = await dependencies.request<{ admin: { completion_toasts: boolean } }>(`${api}/settings`);
        if (settings.admin?.completion_toasts !== true) return;
        const deadline = dependencies.now() + maxDuration;
        let errors = 0;
        let requestedAt = expectedRequestedAt;
        // Both elapsed time and attempts bound the lifecycle, including faulty clocks.
        for (let attempt = 0; attempt < 1800 && dependencies.now() < deadline; attempt++) {
          try {
            if (await actor() !== actorId) return;
            const { document } = await dependencies.request<{ document: DocumentRecord }>(`${api}/${encodeURIComponent(jobId)}`);
            if (document.requested_by?.type !== "user" || document.requested_by.id !== actorId) return;
            if (!document.requested_at) return;
            requestedAt ??= document.requested_at;
            if (document.requested_at !== requestedAt) return;
            const generation = `${key}:${document.requested_at}`;
            if (completed.has(generation)) return;
            if (terminal.has(document.status)) {
              // Recheck authentication after the detail request, before displaying names or filenames.
              if (await actor() !== actorId) return;
              const { document: latest } = await dependencies.request<{ document: DocumentRecord }>(`${api}/${encodeURIComponent(jobId)}`);
              if (latest.requested_by?.type !== "user" || latest.requested_by.id !== actorId) return;
              if (latest.requested_at !== requestedAt) return;
              if (latest.status !== document.status) continue;
              if (await actor() !== actorId) return;
              completed.add(generation);
              if (completed.size > 256) completed.delete(completed.values().next().value!);
              await dependencies.notify(document);
              return;
            }
            errors = 0;
          } catch (error) {
            const status = (error as { status?: number; statusCode?: number })?.status ?? (error as { statusCode?: number })?.statusCode;
            if ([401, 403, 404].includes(status ?? 0) || ++errors >= 3) return;
          }
          await dependencies.wait(1000 * Math.max(1, errors));
        }
      })();
      active.set(key, subscription);
      try { await subscription; } finally { if (active.get(key) === subscription) active.delete(key); }
    } catch { /* Optional notifications must never turn a successful request into an error. */ }
  };
}
