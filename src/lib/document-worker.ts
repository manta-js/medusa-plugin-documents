import type { MedusaContainer } from "@medusajs/framework/types";
import { DOCUMENTS_MODULE } from "../modules/documents";
import { processDocumentJob } from "../async";
import type { DocumentJob, DocumentExecutionIdentity } from "./job-types";

const tasks = new WeakMap<object, Map<string, Promise<DocumentJob | null>>>();
const closing = new WeakSet<object>();

/** Execute once per local worker and track finite work for graceful shutdown.
 * Scheduling and retries belong to the native document workflow.
 */
export function runDocumentWorker(container: MedusaContainer, jobId: string, expected?: DocumentExecutionIdentity): Promise<DocumentJob | null> {
  const service = container.resolve<object>(DOCUMENTS_MODULE);
  if (closing.has(service)) return Promise.resolve(null);
  let running = tasks.get(service);
  if (!running) { running = new Map(); tasks.set(service, running); }
  const taskKey = expected ? JSON.stringify([jobId, expected.workflow_transaction_id]) : jobId;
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
