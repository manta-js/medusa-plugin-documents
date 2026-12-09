import {
  createStep,
  createWorkflow,
  WorkflowResponse,
} from "@medusajs/framework/workflows-sdk";
import { Modules } from "@medusajs/framework/utils";
import {
  DOCUMENT_JOB_EVENT,
  DOCUMENT_JOB_STEP,
  DOCUMENT_JOB_WORKFLOW,
} from "../async";
const waitForDocumentWorker = createStep(
  { name: DOCUMENT_JOB_STEP, async: true },
  async (input: { job_id: string }, { container }) => {
    await container
      .resolve<any>(Modules.EVENT_BUS)
      .emit({ name: DOCUMENT_JOB_EVENT, data: { job_id: input.job_id } });
  },
);
export const documentJobWorkflow = createWorkflow(
  { name: DOCUMENT_JOB_WORKFLOW, store: true },
  (input: { job_id: string }) =>
    new WorkflowResponse(waitForDocumentWorker(input)),
);
