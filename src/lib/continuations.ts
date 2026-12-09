import type {
  IWorkflowEngineService,
  MedusaContainer,
} from "@medusajs/framework/types";
import { Modules, MedusaError } from "@medusajs/framework/utils";
import { StepResponse } from "@medusajs/framework/workflows-sdk";
import { DOCUMENTS_MODULE } from "../modules/documents";
import type DocumentsModuleService from "../modules/documents/service";
import type { DocumentJob } from "./job-types";

export type DocumentJobResult = Pick<
  DocumentJob,
  "file_id" | "checksum" | "mime_type" | "byte_size"
> & { job_id: string; status: "ready" };
export type DocumentContinuationContext = {
  idempotencyKey: string;
  workflowId: string;
  transactionId?: string;
  stepName: string;
};
const terminal = (job: DocumentJob) =>
  ["ready", "failed", "cancelled"].includes(job.status);
function failureMessage(job: DocumentJob) {
  return `Document job ${job.id} ${job.status}${job.error_code ? ` (${job.error_code})` : ""}`;
}
function response(job: DocumentJob) {
  return new StepResponse<DocumentJobResult>({
    job_id: job.id,
    status: "ready",
    file_id: job.file_id,
    checksum: job.checksum,
    mime_type: job.mime_type,
    byte_size: job.byte_size,
  });
}

/** Server-only: identity comes exclusively from the SDK execution context. */
export async function registerDocumentJobWaiter(
  container: MedusaContainer,
  input: { job_id: string },
  context: DocumentContinuationContext,
) {
  if (
    !input.job_id ||
    !context.idempotencyKey ||
    !context.workflowId ||
    !context.transactionId ||
    !context.stepName
  )
    throw new MedusaError(
      MedusaError.Types.INVALID_DATA,
      "Document await requires native workflow step context and job_id",
    );
  const service = container.resolve<DocumentsModuleService>(DOCUMENTS_MODULE);
  // Reject a missing/soft-deleted document before creating durable parent state.
  await service.retrieveDocumentJob(input.job_id);
  await service.registerDocumentContinuation({
    job_id: input.job_id,
    continuation_key: context.idempotencyKey,
    workflow_id: context.workflowId,
    transaction_id: context.transactionId,
    step_id: context.stepName,
  });
  // Re-read after registration so a terminal transition cannot escape delivery.
  // Every parent, including an already terminal job, follows the same serialized
  // native delivery path. Returning a synchronous response would race that path.
  const job = (await service.retrieveDocumentJob(input.job_id)) as unknown as DocumentJob;
  if (terminal(job))
    void drainDocumentJobContinuations(container, input.job_id).catch(() => undefined);
  return undefined;
}

async function confirmedOutcome(
  engine: IWorkflowEngineService,
  waiter: any,
  ready: boolean,
) {
  const execution = await engine.retrieveWorkflowExecution({
    workflow_id: waiter.workflow_id,
    transaction_id: waiter.transaction_id,
  });
  const steps = Object.values(execution.execution?.steps ?? {}) as any[];
  const step = steps.find(
    (candidate) => candidate.definition?.action === waiter.step_id,
  );
  // Check invoke even when the parent is compensating. Unknown/absent/skipped is never acknowledgement.
  return ready
    ? step?.invoke?.status === "ok" && step?.invoke?.state === "done"
    : step?.invoke?.status === "permanent_failure" &&
        step?.invoke?.state === "failed";
}

/** Reconciliation scans subscriptions independently of the internal worker workflow ack. */
export async function drainDocumentJobContinuations(
  container: MedusaContainer,
  jobId?: string,
) {
  const service = container.resolve<DocumentsModuleService>(DOCUMENTS_MODULE);
  const waiters = await service.listPendingDocumentContinuations(jobId);
  for (const pending of waiters) {
    await service.withDocumentContinuation(pending.id, async (waiter) => {
      const job = (await service.retrieveDocumentJob(
        waiter.job_id,
      )) as unknown as DocumentJob;
      if (!terminal(job)) return false;
      const engine = container.resolve<IWorkflowEngineService>(
        Modules.WORKFLOW_ENGINE,
      );
      // Recover native acceptance committed before a previous process lost its DB
      // acknowledgement. Do not invoke the parent again in that crash window.
      try {
        if (await confirmedOutcome(engine, waiter, job.status === "ready")) return true;
      } catch {
        // Missing execution before its async step is waiting is retried by delivery.
      }
      try {
        const args = {
          idempotencyKey: waiter.continuation_key,
          stepResponse:
            job.status === "ready"
              ? response(job)
              : new Error(failureMessage(job)),
          options: {
            throwOnError: false,
            ...(job.status !== "ready" ? { forcePermanentFailure: true } : {}),
          },
        };
        const result =
          job.status === "ready"
            ? await engine.setStepSuccess(args)
            : await engine.setStepFailure(args);
        if (result?.thrownError) throw result.thrownError;
      } catch (error) {
        // Acceptance can precede a process crash. Only persisted native invoke state proves it.
        if (!(await confirmedOutcome(engine, waiter, job.status === "ready")))
          throw error;
      }
      return true;
    }).catch(() => undefined);
  }
}
