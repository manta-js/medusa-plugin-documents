import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils";
import { DOCUMENTS_MODULE } from "../modules/documents";
import { processDocumentJob, DOCUMENT_JOB_EVENT } from "../async";

const tasks = new WeakMap<object, Map<string, Promise<unknown>>>();
const closing = new WeakSet<object>();

/** Events wake the durable PostgreSQL queue; rendering must not occupy the shared event bus. */
export function wakeDocumentWorker(container: MedusaContainer, jobId: string): void {
  const service = container.resolve<object>(DOCUMENTS_MODULE);
  if (closing.has(service)) return;
  let running = tasks.get(service);
  if (!running) { running = new Map(); tasks.set(service, running); }
  if (running.has(jobId)) return;
  const owned = running;
  const task = processDocumentJob(container, jobId)
    .catch(error => {
      // The durable job retains its state. An expired lease is recovered after process loss.
      try { container.resolve<any>(ContainerRegistrationKeys.LOGGER).error(`Document worker failed for ${jobId}`, error); } catch { /* Logging must not create an unhandled background rejection. */ }
    })
    .finally(() => { if (owned.get(jobId) === task) owned.delete(jobId); });
  owned.set(jobId, task);
}

/** Let finite tasks finish before module resources close, without hanging shutdown.
 * Remaining work stays fenced in PostgreSQL for recovery by the next worker.
 */
export async function prepareDocumentWorkerShutdown(service: object, timeoutMs: number): Promise<void> {
  closing.add(service);
  const active = [...(tasks.get(service)?.values() ?? [])];
  if (!active.length) return;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      Promise.allSettled(active),
      new Promise<void>(resolve => { timer = setTimeout(resolve, timeoutMs); }),
    ]);
  } finally { if (timer) clearTimeout(timer); }
}

/** The persisted job is the outbox. A transient broker failure must not permanently fail its internal waiting step. */
export async function requestDocumentWorkerWakeup(container: MedusaContainer, jobId: string): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const service = container.resolve<{ dispatchTimeoutMs?: number }>(DOCUMENTS_MODULE);
    const pending = Promise.resolve(container.resolve<any>(Modules.EVENT_BUS).emit({ name: DOCUMENT_JOB_EVENT, data: { job_id: jobId } }));
    await Promise.race([
      pending,
      new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error("Document broker wakeup timed out")), service.dispatchTimeoutMs ?? 250); }),
    ]);
  } catch {
    try { container.resolve<any>(ContainerRegistrationKeys.LOGGER).warn(`Document ${jobId} awaiting durable broker reconciliation`); } catch { /* Logging must not fail the durable waiting step. */ }
  } finally { if (timer) clearTimeout(timer); }
}
