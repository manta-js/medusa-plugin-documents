import {
  createStep,
  createWorkflow,
  WorkflowResponse,
} from "@medusajs/framework/workflows-sdk";
import { requestDocumentWorkerWakeup } from "../lib/document-worker";
import {
  DOCUMENT_JOB_STEP,
  DOCUMENT_JOB_WORKFLOW,
} from "../async";
const waitForDocumentWorker = createStep(
  { name: DOCUMENT_JOB_STEP, async: true },
  async (input: { job_id: string }, { container }) => {
    await requestDocumentWorkerWakeup(container, input.job_id);
  },
);
export const documentJobWorkflow = createWorkflow(
  { name: DOCUMENT_JOB_WORKFLOW, store: true, retentionTime: 86400 },
  (input: { job_id: string }) =>
    new WorkflowResponse(waitForDocumentWorker(input)),
);
