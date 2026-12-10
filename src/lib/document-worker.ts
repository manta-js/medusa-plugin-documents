import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils";
import { DOCUMENTS_MODULE } from "../modules/documents";
import { processDocumentJob, DOCUMENT_JOB_EVENT } from "../async";
import type { DocumentJob, DocumentExecutionIdentity } from "./job-types";

const tasks = new WeakMap<object, Map<string, Promise<DocumentJob | null>>>();
const closing = new WeakSet<object>();

/** Events wake the durable PostgreSQL queue; rendering must not occupy the shared event bus. */
export function wakeDocumentWorker(container: MedusaContainer, jobId: string, expected?: DocumentExecutionIdentity): void {
  void runDocumentWorker(container, jobId, expected).catch(error => {
    try { container.resolve<any>(ContainerRegistrationKeys.LOGGER).error(`Document worker failed for ${jobId}`, error); } catch { /* Do not create an unhandled background rejection. */ }
  });
}

/** Execute once per local worker and track finite work for graceful shutdown.
 * Scheduling and retries belong to the native workflow for v2 jobs.
 */
export function runDocumentWorker(container: MedusaContainer, jobId: string, expected?: DocumentExecutionIdentity): Promise<DocumentJob | null> {
  const service = container.resolve<object>(DOCUMENTS_MODULE);
  if (closing.has(service)) return Promise.resolve(null);
  let running = tasks.get(service);
  if (!running) { running = new Map(); tasks.set(service, running); }
  const taskKey = expected ? JSON.stringify([jobId, expected.execution_version, expected.workflow_transaction_id]) : jobId;
  if (running.has(taskKey)) return Promise.resolve(null);
  const owned = running;
  const task = processDocumentJob(container, jobId, expected).finally(() => { if (owned.get(taskKey) === task) owned.delete(taskKey); });
  owned.set(taskKey, task);
  return task;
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
