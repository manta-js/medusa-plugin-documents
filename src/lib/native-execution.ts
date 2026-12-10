import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { DOCUMENTS_MODULE } from "../modules/documents";
import type DocumentsModuleService from "../modules/documents/service";
import type { DocumentJob } from "./job-types";
import { runDocumentWorker } from "./document-worker";

export type NativeDocumentInput = { job_id: string; execution_id: string };
export type NativeDocumentOutcome = NativeDocumentInput & { status: "ready" | "failed" | "cancelled" | "superseded" };
const terminal = (job: DocumentJob) => ["ready", "failed", "cancelled"].includes(job.status);

function serverOnly(container: MedusaContainer): boolean {
  const config = container.resolve<{ projectConfig?: { workerMode?: string } } | undefined>(ContainerRegistrationKeys.CONFIG_MODULE, { allowUnregistered: true });
  return (config?.projectConfig?.workerMode ?? process.env.MEDUSA_WORKER_MODE ?? "shared") === "server";
}

/** Medusa schedules waiting retries; PostgreSQL protects scarce rendering capacity
 * and the canonical File against overlapping native retries and old workers.
 */
export async function executeNativeDocumentStep(container: MedusaContainer, input: NativeDocumentInput): Promise<NativeDocumentOutcome | undefined> {
  const service = container.resolve<DocumentsModuleService>(DOCUMENTS_MODULE);
  const current = await service.retrieveDocumentJob(input.job_id) as unknown as DocumentJob;
  if (current.execution_version !== 2 || current.workflow_transaction_id !== input.execution_id)
    return { ...input, status: "superseded" };
  if (terminal(current)) return { ...input, status: current.status as NativeDocumentOutcome["status"] };
  // engine.run executes its first callback in the calling process. Only the
  // native Redis retry runs on a worker when admission uses server-only mode.
  if (serverOnly(container)) return undefined;
  let failure: unknown;
  try { await runDocumentWorker(container, input.job_id); }
  catch (error) { failure = error; }
  const result = await service.retrieveDocumentJob(input.job_id) as unknown as DocumentJob;
  if (result.workflow_transaction_id !== input.execution_id) return { ...input, status: "superseded" };
  if (terminal(result)) return { ...input, status: result.status as NativeDocumentOutcome["status"] };
  if (failure) throw failure;
  // Capacity unavailable, a healthy owner, or a stale attempt still recovering.
  // No custom timer or broker message: the native awaiting retry owns the wakeup.
  return undefined;
}

/** Final native step: a lost response retries this idempotent write, not rendering. */
export async function finalizeNativeDocumentStep(container: MedusaContainer, input: NativeDocumentOutcome): Promise<void> {
  if (input.status === "superseded") return;
  const service = container.resolve<DocumentsModuleService>(DOCUMENTS_MODULE);
  const job = await service.retrieveDocumentJob(input.job_id) as unknown as DocumentJob;
  if (job.execution_version === 2 && terminal(job) && job.workflow_transaction_id === input.execution_id)
    await service.acknowledgeDocumentJob(input.job_id, input.execution_id);
}
